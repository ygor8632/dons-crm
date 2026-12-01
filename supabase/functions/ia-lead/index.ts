// Edge Function: IA que resume o lead e sugere o próximo passo.
//
// POST { lead_id } com o JWT do usuário. Lê o lead, as anotações, o histórico, os
// follow-ups e as últimas mensagens do WhatsApp COM O JWT (o RLS decide o que a
// pessoa pode ver), confere o limite mensal da empresa, chama o Claude Haiku 5.5
// e guarda o resultado em lead_ia (reabrir a ficha não gasta de novo).
// Cada chamada entra em ia_usos com tokens e custo (a conta da Anthropic é da Dons).
//
// Não manda para a IA: telefone, e-mail, CPF/CNPJ nem número de WhatsApp.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk@1.15.0';
import { zodOutputFormat } from 'npm:@anthropic-ai/sdk@1.15.0/helpers/zod';
import { z } from 'npm:zod@4.6.7';

const MODELO = 'claude-haiku-5-5';
// Claude Haiku 5.5 (prompt até 100 mil tokens): US$ 0,10 por milhão de entrada e US$ 0,50 de saída
const PRECO_ENTRADA = 0.10 / 1e6;
const PRECO_SAIDA = 0.50 / 1e6;

const URL_SB = Deno.env.get('SUPABASE_URL')!;
const db = createClient(URL_SB, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const falha = (erro: string, status = 400) => json({ erro }, status);

const Saida = z.object({
  resumo: z.string(),
  temperatura: z.enum(['quente', 'morno', 'frio']),
  proximo_passo: z.object({
    acao: z.enum(['whatsapp', 'ligacao', 'email', 'reuniao', 'proposta', 'aguardar']),
    em_dias: z.number().int(),
    descricao: z.string(),
  }),
  mensagem: z.string(),
  alerta: z.string().nullable(),
});

const SISTEMA = `Você é o assistente de vendas dentro de um CRM usado por pequenas e médias empresas brasileiras que vendem pelo WhatsApp.
Recebe os dados de UM lead (negociação) e devolve, em português do Brasil:
- resumo: 2 a 4 frases sobre quem é o cliente, o que quer, em que pé está a negociação e o que foi combinado. Só fatos que estão nos dados; se houver pouca informação, diga isso com franqueza.
- temperatura: quente (pronto para fechar ou respondendo rápido), morno (interessado, sem urgência) ou frio (sem resposta há tempo, objeções fortes ou pouca informação).
- proximo_passo: a ação mais útil agora (whatsapp, ligacao, email, reuniao, proposta ou aguardar), em quantos dias a partir de hoje (0 a 30) e uma descrição curta e concreta do que fazer.
- mensagem: um rascunho de WhatsApp pronto para o vendedor enviar, curto (até 4 linhas), cordial e natural, tratando o cliente pelo primeiro nome, sem promessas de preço, prazo ou desconto que não estejam nos dados. Se o cliente pediu para não ser contatado, devolva mensagem vazia.
- alerta: um risco que o vendedor precisa ver (follow-up atrasado, cliente sem resposta, objeção sem tratamento, dados faltando), ou null.
Não invente informações. Escreva como um colega experiente de vendas, direto e sem jargão.`;

type Obj = Record<string, unknown>;
const hoje = () => new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
const data = (iso: unknown) => (typeof iso === 'string' ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const corta = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return falha('Método não permitido', 405);

  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: { user } } = await db.auth.getUser(jwt);
  if (!user) return falha('Entre novamente para continuar.', 401);
  const { data: perfil } = await db.from('perfis').select('id, empresa_id, nome').eq('id', user.id).maybeSingle();
  if (!perfil?.empresa_id) return falha('Usuário sem empresa.', 403);
  const comoUsuario = createClient(URL_SB, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${jwt}` } } });

  let leadId = '';
  try { leadId = String((await req.json())?.lead_id ?? ''); } catch { /* corpo inválido */ }
  if (!/^[0-9a-f-]{36}$/.test(leadId)) return falha('Lead inválido.');

  const chave = Deno.env.get('ANTHROPIC_API_KEY');
  if (!chave) return falha('A IA ainda não foi ativada. Fale com a Dons.', 503);

  // Lead visível para quem pediu (RLS)
  const { data: lead } = await comoUsuario.from('leads')
    .select('id, nome, origem, campanha, valor, situacao, motivo_perda, etapa_id, etapa_desde, ultima_atividade_em, created_at, nao_contatar, anonimizado_em, probabilidade, vendedor:perfis(nome)')
    .eq('id', leadId).maybeSingle();
  if (!lead) return falha('Lead não encontrado.', 404);
  if (lead.anonimizado_em) return falha('Os dados deste lead foram apagados (LGPD).', 409);

  // Limite do mês
  const { data: emp } = await db.from('empresas').select('nome, segmento, ia_limite_mensal').eq('id', perfil.empresa_id).single();
  const inicioMes = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  inicioMes.setDate(1); inicioMes.setHours(0, 0, 0, 0);
  const { count: usados } = await db.from('ia_usos').select('id', { count: 'exact', head: true })
    .eq('empresa_id', perfil.empresa_id).eq('ok', true).gte('criado_em', new Date(inicioMes.getTime() + 3 * 3600e3).toISOString());
  const limite = emp?.ia_limite_mensal ?? 0;
  if (limite <= 0) return falha('A IA está desligada para esta empresa. Fale com a Dons.', 403);
  if ((usados ?? 0) >= limite) return falha(`O limite de ${limite} resumos deste mês acabou. Ele renova no dia 1.`, 429);

  // Contexto (tudo pelo RLS)
  const [{ data: etapas }, { data: notas }, { data: ativ }, { data: tarefas }, { data: conversa }] = await Promise.all([
    comoUsuario.from('etapas_funil').select('id, nome, ordem').eq('empresa_id', perfil.empresa_id).order('ordem'),
    comoUsuario.from('lead_anotacoes').select('texto, created_at').eq('lead_id', leadId).order('created_at', { ascending: false }).limit(15),
    comoUsuario.from('lead_atividades').select('tipo, descricao, created_at').eq('lead_id', leadId).order('created_at', { ascending: false }).limit(20),
    comoUsuario.from('tarefas').select('descricao, data_vencimento, concluida').eq('lead_id', leadId).order('data_vencimento', { ascending: false }).limit(10),
    comoUsuario.from('whatsapp_conversas').select('id, anuncio_titulo').eq('lead_id', leadId).maybeSingle(),
  ]);
  const { data: msgs } = conversa
    ? await comoUsuario.from('whatsapp_mensagens').select('direcao, tipo, texto, criado_em').eq('conversa_id', conversa.id).order('criado_em', { ascending: false }).limit(30)
    : { data: [] as Obj[] };

  const etapa = (etapas ?? []).find((e) => e.id === lead.etapa_id);
  const primeiroNome = corta(lead.nome, 60).split(' ')[0];
  const vendedor = (lead.vendedor as { nome?: string } | null)?.nome;
  const linhas = [
    `Hoje é ${hoje()}.`,
    `Empresa que vende: ${corta(emp?.nome, 80)}${emp?.segmento ? ` (segmento: ${emp.segmento})` : ''}.`,
    `Funil: ${(etapas ?? []).map((e) => e.nome).join(' → ')}.`,
    '',
    `LEAD: ${corta(lead.nome, 100)} (primeiro nome: ${primeiroNome})`,
    `Etapa: ${etapa?.nome ?? 'sem etapa'} desde ${data(lead.etapa_desde)} · Situação: ${lead.situacao}${lead.motivo_perda ? ` (motivo: ${corta(lead.motivo_perda, 120)})` : ''}`,
    `Valor: ${Number(lead.valor) > 0 ? `R$ ${Number(lead.valor).toLocaleString('pt-BR')}` : 'não informado'} · Chance: ${lead.probabilidade ?? 'padrão da etapa'}%`,
    `Origem: ${lead.origem ?? 'não informada'}${lead.campanha ? ` · campanha ${corta(lead.campanha, 120)}` : ''}${conversa?.anuncio_titulo ? ` · veio do anúncio "${corta(conversa.anuncio_titulo, 120)}"` : ''}`,
    `Responsável: ${vendedor ?? 'sem responsável'} · Criado em ${data(lead.created_at)} · Última atividade ${data(lead.ultima_atividade_em)}`,
    lead.nao_contatar ? 'ATENÇÃO: o cliente pediu para não ser contatado (LGPD). Não sugira mensagem.' : '',
    '',
    'ANOTAÇÕES (mais recentes primeiro):',
    ...((notas ?? []).length ? (notas ?? []).map((n) => `- ${data(n.created_at)}: ${corta(n.texto, 600)}`) : ['- nenhuma']),
    '',
    'FOLLOW-UPS:',
    ...((tarefas ?? []).length ? (tarefas ?? []).map((t) => `- ${t.concluida ? 'feito' : new Date(t.data_vencimento) < new Date() ? 'ATRASADO' : 'pendente'} · ${data(t.data_vencimento)}: ${corta(t.descricao, 200)}`) : ['- nenhum']),
    '',
    'HISTÓRICO:',
    ...((ativ ?? []).length ? (ativ ?? []).map((a) => `- ${data(a.created_at)} [${a.tipo}] ${corta(a.descricao, 200)}`) : ['- vazio']),
    '',
    'WHATSAPP (últimas mensagens, mais antigas primeiro):',
    ...((msgs ?? []).length ? [...(msgs ?? [])].reverse().map((m) => `- ${data(m.criado_em)} ${m.direcao === 'entrada' ? 'Cliente' : 'Empresa'}: ${m.texto ? corta(m.texto, 400) : `[${m.tipo}]`}`) : ['- sem conversa no WhatsApp oficial']),
  ].filter((l) => l !== null);
  const contexto = linhas.join('\n').slice(0, 60000);

  const anthropic = new Anthropic({ apiKey: chave, maxRetries: 2, timeout: 45_000 });
  const registrar = (ok: boolean, entrada = 0, saida = 0) => db.from('ia_usos').insert({
    empresa_id: perfil.empresa_id, usuario_id: perfil.id, lead_id: leadId, tipo: 'resumo', modelo: MODELO,
    tokens_entrada: entrada, tokens_saida: saida, custo_usd: Number((entrada * PRECO_ENTRADA + saida * PRECO_SAIDA).toFixed(6)), ok,
  });

  try {
    const r = await anthropic.messages.parse({
      model: MODELO,
      max_tokens: 4000,
      output_config: { effort: 'low', format: zodOutputFormat(Saida) },
      system: SISTEMA,
      messages: [{ role: 'user', content: contexto }],
    });
    const entrada = r.usage.input_tokens + (r.usage.cache_read_input_tokens ?? 0) + (r.usage.cache_creation_input_tokens ?? 0);
    if (r.stop_reason === 'refusal' || !r.parsed_output) {
      // Recusa ou resposta cortada: registra o custo, mas não conta no limite
      await registrar(false, entrada, r.usage.output_tokens);
      return falha(r.stop_reason === 'refusal' ? 'A IA não quis responder sobre este lead. Tente de novo depois de anotar mais detalhes.' : 'A IA não conseguiu montar o resumo. Tente de novo.', 502);
    }
    const s = r.parsed_output;
    const resultado = {
      lead_id: leadId, empresa_id: perfil.empresa_id,
      resumo: corta(s.resumo, 2000),
      proximo_passo: { acao: s.proximo_passo.acao, em_dias: Math.min(30, Math.max(0, Math.round(s.proximo_passo.em_dias))), descricao: corta(s.proximo_passo.descricao, 300), temperatura: s.temperatura },
      mensagem: lead.nao_contatar ? null : (s.mensagem.trim().slice(0, 2000) || null),
      alerta: s.alerta ? corta(s.alerta, 500) : null,
      gerado_por: perfil.id, gerado_em: new Date().toISOString(),
    };
    await db.from('lead_ia').upsert(resultado, { onConflict: 'lead_id' });
    await registrar(true, entrada, r.usage.output_tokens);
    return json({ resultado, usados: (usados ?? 0) + 1, limite });
  } catch (e) {
    await registrar(false);
    if (e instanceof Anthropic.RateLimitError) return falha('A IA está ocupada agora. Tente de novo em alguns segundos.', 503);
    if (e instanceof Anthropic.AuthenticationError) return falha('A chave da IA está inválida. Fale com a Dons.', 503);
    if (e instanceof Anthropic.APIError) return falha(`A IA não respondeu (erro ${e.status ?? 'de conexão'}). Tente de novo.`, 502);
    return falha('A IA não respondeu. Tente de novo.', 502);
  }
});
