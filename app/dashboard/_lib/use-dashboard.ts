'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { createClient } from '@/utils/supabase/client';
import { TEMPLATES, templatePorId, type TemplateSegmento } from '@/lib/templates-segmento';

export type EmpresaAdmin = {
  id: string;
  nome: string;
  email?: string | null;
  plano?: string | null;
  ativo: boolean;
  valido_ate?: string | null;
  cor_primaria?: string | null;
  created_at: string;
  logo_url?: string | null;
  segmento?: string | null;
  motivos_perda?: string[] | null;
  /** Itens marcados à mão: { treinamento: "2026-11-23T…", planilha: "dispensado", inicio: "…" } */
  implantacao?: Record<string, string> | null;
  /** Cobrança: preço combinado (sobrepõe o do plano), dia do vencimento e subdomínio. */
  preco_mensal?: number | null;
  dia_vencimento?: number;
  subdominio?: string | null;
  ia_limite_mensal?: number;
};

/** Plano com preço (nulo = sob consulta), limite de usuários (nulo = sem limite) e IA padrão. */
export type Plano = { id: string; nome: string; preco_mensal: number | null; limite_usuarios: number | null; ia_limite_mensal: number; descricao: string | null; ordem: number };
export type StatusFatura = 'aberta' | 'paga' | 'cancelada';
export type FormaPagamento = 'pix' | 'boleto' | 'cartao' | 'transferencia' | 'outro';
export type Fatura = {
  id: string; empresa_id: string; competencia: string; plano: string; valor: number; vencimento: string;
  status: StatusFatura; pago_em: string | null; forma: FormaPagamento | null; observacao: string | null; criado_em: string;
};

/** Hoje no fuso de Brasília, AAAA-MM-DD. */
export const hojeBR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
/** Fatura em aberto com vencimento já passado. */
export const faturaVencida = (f: Fatura) => f.status === 'aberta' && f.vencimento < hojeBR();
/** Domínio base dos subdomínios dos clientes. */
export const DOMINIO_CLIENTES = 'crm.donstech.com.br';

/** O que o banco mede sozinho para o checklist (função checklist_implantacao). */
export type ChecklistAuto = {
  empresa_id: string;
  tem_logo: boolean;
  etapas: number;
  membros: number;
  acessaram: number;
  importados: number;
  leads_webhook: number;
  modelos: number;
  leads: number;
};

export type ItemChecklist = { id: string; titulo: string; dica: string; auto?: (c: ChecklistAuto) => boolean; podeDispensar?: boolean };

/** Escopo da implantação: o que a Dons entrega em até 7 dias. */
export const ITENS_CHECKLIST: ItemChecklist[] = [
  { id: 'marca', titulo: 'Marca configurada', dica: 'Logo e cor da empresa no painel.', auto: (c) => c.tem_logo },
  { id: 'funil', titulo: 'Funil revisado com o cliente', dica: 'Etapas, chance de fechar e prazo de "parado" conferidos na reunião.' },
  { id: 'planilha', titulo: 'Planilha importada', dica: 'Contatos que o cliente já tinha, sem repetidos.', auto: (c) => c.importados > 0, podeDispensar: true },
  { id: 'equipe', titulo: 'Equipe convidada', dica: 'Pelo menos um vendedor além do administrador.', auto: (c) => c.membros >= 2, podeDispensar: true },
  { id: 'acesso', titulo: 'Equipe entrou no CRM', dica: 'Todos os convidados criaram a senha e entraram.', auto: (c) => c.membros > 0 && c.acessaram >= c.membros },
  { id: 'site', titulo: 'Site ligado', dica: 'Primeiro lead chegou sozinho pelo webhook.', auto: (c) => c.leads_webhook > 0, podeDispensar: true },
  { id: 'mensagens', titulo: 'Mensagens prontas', dica: 'Pelo menos uma mensagem de WhatsApp cadastrada.', auto: (c) => c.modelos > 0 },
  { id: 'treinamento', titulo: 'Treinamento feito', dica: 'Equipe treinada na tela Hoje, no Kanban e na ficha do lead.' },
];

export const PRAZO_IMPLANTACAO = 7;

/** Situação de cada item: feito sozinho, marcado à mão, dispensado ou pendente. */
export function situacaoChecklist(emp: EmpresaAdmin, auto?: ChecklistAuto) {
  const marcas = emp.implantacao ?? {};
  const itens = ITENS_CHECKLIST.map((item) => {
    const marca = marcas[item.id];
    const feitoAuto = !!(auto && item.auto?.(auto));
    const estado: 'auto' | 'manual' | 'dispensado' | 'pendente' = feitoAuto ? 'auto' : marca === 'dispensado' ? 'dispensado' : marca ? 'manual' : 'pendente';
    return { ...item, estado, em: marca && marca !== 'dispensado' ? marca : null };
  });
  const feitos = itens.filter((i) => i.estado !== 'pendente').length;
  // Empresas criadas antes do checklist não têm data de início: ficam sem prazo
  const inicio = marcas.inicio ?? null;
  const dia = inicio ? Math.max(1, Math.floor((Date.now() - new Date(inicio).getTime()) / 864e5) + 1) : null;
  return { itens, feitos, total: itens.length, completo: feitos === itens.length, dia, atrasado: dia != null && feitos < itens.length && dia > PRAZO_IMPLANTACAO };
}

export const PLANOS = [
  { id: 'trial', label: 'Trial' },
  { id: 'basico', label: 'Básico' },
  { id: 'pro', label: 'Pro' },
  { id: 'enterprise', label: 'Enterprise' },
] as const;

export const rotuloPlano = (p?: string | null) => PLANOS.find((x) => x.id === p)?.label ?? (p || '—');

/** Dias até a validade (negativo = vencido; null = vitalício). */
export function diasParaVencer(valido_ate?: string | null) {
  if (!valido_ate) return null;
  return Math.ceil((new Date(valido_ate).getTime() - Date.now()) / 864e5);
}

/** Uso da IA no mês por empresa (função ia_uso_empresas). */
export type UsoIA = { empresa_id: string; usados: number; custo_usd: number; limite: number };

/** Números de adoção de uma empresa (função saude_empresas do banco). */
export type SaudeEmpresa = {
  empresa_id: string;
  usuarios: number;
  ativos_7d: number;
  leads_7d: number;
  leads_7d_anterior: number;
  abertos: number;
  sem_proximo_passo: number;
  atrasados: number;
  parados: number;
  ultima_atividade: string | null;
};

export type NivelSaude = 'risco' | 'atencao' | 'saudavel' | 'sem_uso';

/** Classifica a adoção e diz por quê, em frases curtas. */
export function avaliarSaude(s: SaudeEmpresa | undefined): { nivel: NivelSaude; motivos: string[] } {
  if (!s || (s.usuarios === 0 && s.abertos === 0 && !s.ultima_atividade)) return { nivel: 'sem_uso', motivos: ['Ainda sem uso'] };
  const risco: string[] = [];
  const atencao: string[] = [];
  const diasSemUso = s.ultima_atividade ? Math.floor((Date.now() - new Date(s.ultima_atividade).getTime()) / 864e5) : null;
  if (s.ativos_7d === 0) risco.push(diasSemUso == null ? 'Ninguém usou ainda' : `Ninguém usou há ${diasSemUso} dias`);
  else if (s.usuarios >= 3 && s.ativos_7d / s.usuarios < 0.5) atencao.push(`Só ${s.ativos_7d} de ${s.usuarios} pessoas usaram na semana`);
  if (s.leads_7d_anterior >= 4 && s.leads_7d <= s.leads_7d_anterior * 0.5) risco.push(`Leads caíram de ${s.leads_7d_anterior} para ${s.leads_7d} na semana`);
  const semPasso = s.abertos ? s.sem_proximo_passo / s.abertos : 0;
  if (s.abertos >= 5 && semPasso >= 0.6) risco.push(`${Math.round(semPasso * 100)}% dos leads sem próximo passo`);
  else if (s.abertos >= 5 && semPasso >= 0.35) atencao.push(`${Math.round(semPasso * 100)}% dos leads sem próximo passo`);
  if (s.atrasados >= 10) risco.push(`${s.atrasados} follow-ups atrasados`);
  else if (s.atrasados >= 3) atencao.push(`${s.atrasados} follow-ups atrasados`);
  if (s.abertos >= 5 && s.parados / s.abertos >= 0.4) atencao.push(`${s.parados} leads parados`);
  if (risco.length) return { nivel: 'risco', motivos: [...risco, ...atencao] };
  if (atencao.length) return { nivel: 'atencao', motivos: atencao };
  return { nivel: 'saudavel', motivos: ['Time usando e funil em dia'] };
}

/** Estado e ações do painel do superadmin. Mesmas consultas da versão anterior. */
export function useDashboard() {
  const router = useRouter();
  const [supabase] = useState(createClient);
  const [carregando, setCarregando] = useState(true);
  const [email, setEmail] = useState<string | null>(null);
  const [meuId, setMeuId] = useState<string | null>(null);
  const [nome, setNome] = useState<string>('');
  const [empresas, setEmpresas] = useState<EmpresaAdmin[]>([]);
  const [perfis, setPerfis] = useState<{ id: string; empresa_id: string | null }[]>([]);
  const [totalLeads, setTotalLeads] = useState(0);
  const [saude, setSaude] = useState<SaudeEmpresa[]>([]);
  const [usoIA, setUsoIA] = useState<UsoIA[]>([]);
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [faturas, setFaturas] = useState<Fatura[]>([]);
  const [checklist, setChecklist] = useState<ChecklistAuto[]>([]);

  const carregar = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { router.push('/login'); return; }
    const { data: meu } = await supabase.from('perfis').select('role, nome').eq('id', session.user.id).single();
    if (meu?.role !== 'superadmin') {
      toast.error('Acesso restrito ao superadmin.');
      router.push('/painel');
      return;
    }
    setEmail(session.user.email ?? null);
    setMeuId(session.user.id);
    setNome((meu?.nome as string) || '');
    const [{ data: emps }, { data: pfs }, { count }, { data: sde, error: erroSaude }, { data: chk, error: erroChk }] = await Promise.all([
      supabase.from('empresas').select('*').order('created_at', { ascending: false }),
      supabase.from('perfis').select('id, empresa_id'),
      supabase.from('leads').select('*', { count: 'exact', head: true }),
      supabase.rpc('saude_empresas'),
      supabase.rpc('checklist_implantacao'),
    ]);
    const [{ data: ia }, { data: pls }, { data: fts }] = await Promise.all([
      supabase.rpc('ia_uso_empresas'),
      supabase.from('planos').select('*').order('ordem'),
      supabase.from('faturas').select('*').order('competencia', { ascending: false }).limit(2000),
    ]);
    setPlanos(((pls as Plano[]) || []).map((p) => ({ ...p, preco_mensal: p.preco_mensal == null ? null : Number(p.preco_mensal) })));
    setFaturas(((fts as Fatura[]) || []).map((f) => ({ ...f, valor: Number(f.valor) })));
    setUsoIA(((ia as UsoIA[]) || []).map((u) => ({ ...u, custo_usd: Number(u.custo_usd) || 0 })));
    if (erroChk) console.error('Checklist de implantação:', erroChk.message);
    setChecklist((chk as ChecklistAuto[]) || []);
    if (erroSaude) console.error('Saúde dos clientes:', erroSaude.message);
    setSaude((sde as SaudeEmpresa[]) || []);
    setEmpresas((emps as EmpresaAdmin[]) || []);
    setPerfis(pfs || []);
    setTotalLeads(count ?? 0);
    setCarregando(false);
  }, [supabase, router]);

  // Busca inicial: os setState acontecem depois dos awaits, não em cascata no render.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar(); }, [carregar]);

  const sair = useCallback(async () => { await supabase.auth.signOut(); router.push('/login'); }, [supabase, router]);

  const alternarStatus = useCallback(async (emp: EmpresaAdmin) => {
    const novo = !emp.ativo;
    const { error } = await supabase.from('empresas').update({ ativo: novo }).eq('id', emp.id);
    if (error) { toast.error('Não foi possível alterar o acesso.'); return; }
    setEmpresas((prev) => prev.map((e) => (e.id === emp.id ? { ...e, ativo: novo } : e)));
    toast.success(novo ? `${emp.nome} reativada` : `${emp.nome} suspensa`);
  }, [supabase]);

  /** Onboarding completo: empresa → funil inicial → convite do admin. */
  /** Grava funil, mensagens e motivos do template. Funil só é trocado se a empresa não tiver leads. */
  const gravarTemplate = useCallback(async (empresaId: string, tpl: TemplateSegmento, trocarFunil: boolean) => {
    let etapasIds: string[] = [];
    if (trocarFunil) {
      await supabase.from('etapas_funil').delete().eq('empresa_id', empresaId);
      const { data, error } = await supabase.from('etapas_funil')
        .insert(tpl.etapas.map((e, i) => ({ empresa_id: empresaId, nome: e.nome, cor: e.cor, ordem: i + 1, probabilidade: e.probabilidade, dias_parado: e.dias_parado })))
        .select('id, ordem');
      if (error) throw new Error('O funil do template não foi gravado.');
      etapasIds = [...(data ?? [])].sort((a, b) => a.ordem - b.ordem).map((e) => e.id as string);
    }
    const mensagens = tpl.mensagens
      .filter((m) => m.etapa == null || etapasIds[m.etapa])
      .map((m, i) => ({ empresa_id: empresaId, etapa_id: m.etapa == null ? null : etapasIds[m.etapa], titulo: m.titulo, texto: m.texto, ordem: i + 1 }));
    if (mensagens.length) await supabase.from('modelos_mensagem').insert(mensagens);
    await supabase.from('empresas').update({ segmento: tpl.id, motivos_perda: tpl.motivos }).eq('id', empresaId);
  }, [supabase]);

  const criarEmpresa = useCallback(async (d: { nome: string; emailAdmin: string; plano: string; validoAte: string; segmento: string }) => {
    try {
      const { data: emp, error } = await supabase.from('empresas').insert([{
        nome: d.nome, email: d.emailAdmin, plano: d.plano,
        valido_ate: d.validoAte ? new Date(d.validoAte).toISOString() : null, ativo: true,
        implantacao: { inicio: new Date().toISOString() },
      }]).select().single();
      if (error) throw new Error('O banco recusou o cadastro da empresa.');

      const tpl = templatePorId(d.segmento) ?? TEMPLATES[0];
      try { await gravarTemplate(emp.id, tpl, true); } catch (e) { console.error('Template:', e); }

      const r = await fetch('/api/equipe/convite', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: d.emailAdmin, empresa_id: emp.id, role: 'admin' }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Falha ao enviar o convite.');

      toast.success(`${d.nome} criada`, { description: `Convite enviado para ${d.emailAdmin}.` });
      void carregar();
      return true;
    } catch (e) {
      toast.error('Não foi possível concluir a implementação', { description: e instanceof Error ? e.message : undefined });
      return false;
    }
  }, [supabase, carregar, gravarTemplate]);

  /** Aplica um template numa empresa existente (funil só se ela ainda não tiver leads). */
  const aplicarTemplate = useCallback(async (emp: EmpresaAdmin, templateId: string) => {
    const tpl = templatePorId(templateId);
    if (!tpl) return false;
    const leads = checklist.find((c) => c.empresa_id === emp.id)?.leads ?? 0;
    try {
      await gravarTemplate(emp.id, tpl, leads === 0);
      toast.success(`Template "${tpl.nome}" aplicado em ${emp.nome}`, {
        description: leads === 0 ? 'Funil, mensagens prontas e motivos de perda.' : 'A empresa já tem leads: o funil foi mantido; entraram mensagens e motivos de perda.',
      });
      void carregar();
      return true;
    } catch (e) {
      toast.error('Não foi possível aplicar o template', { description: e instanceof Error ? e.message : undefined });
      return false;
    }
  }, [checklist, gravarTemplate, carregar]);

  /** Marca, desmarca ou dispensa um item manual do checklist. */
  const marcarItem = useCallback(async (emp: EmpresaAdmin, itemId: string, valor: 'feito' | 'dispensado' | null) => {
    const atual = { ...(emp.implantacao ?? {}) };
    if (valor === null) delete atual[itemId];
    else atual[itemId] = valor === 'feito' ? new Date().toISOString() : 'dispensado';
    setEmpresas((prev) => prev.map((e) => (e.id === emp.id ? { ...e, implantacao: atual } : e)));
    const { error } = await supabase.from('empresas').update({ implantacao: atual }).eq('id', emp.id);
    if (error) { toast.error('Não foi possível salvar o checklist.'); void carregar(); }
  }, [supabase, carregar]);

  const salvarNome = useCallback(async (novo: string) => {
    if (!meuId) return false;
    const { error } = await supabase.from('perfis').update({ nome: novo }).eq('id', meuId);
    if (error) { toast.error('Não foi possível salvar o nome.'); return false; }
    setNome(novo);
    toast.success('Nome atualizado');
    return true;
  }, [meuId, supabase]);

  const membros = useCallback((empresaId: string) => perfis.filter((p) => p.empresa_id === empresaId).length, [perfis]);

  /** Resumos de IA por mês que a empresa pode gerar (0 desliga). Custo na conta da Dons. */
  const salvarLimiteIA = useCallback(async (empresaId: string, limite: number) => {
    const { error } = await supabase.from('empresas').update({ ia_limite_mensal: limite }).eq('id', empresaId);
    if (error) { toast.error('Não foi possível salvar o limite.'); return false; }
    setUsoIA((l) => l.map((u) => (u.empresa_id === empresaId ? { ...u, limite } : u)));
    toast.success(limite ? `Limite salvo: ${limite} resumos por mês.` : 'IA desligada para esta empresa.');
    return true;
  }, [supabase]);

  /* ---------------- Cobrança ---------------- */

  const erroRPC = (msg: string, e: { message?: string } | null) => toast.error(e?.message && !/^(new row|duplicate|violates)/.test(e.message) ? e.message : msg);

  const salvarPlano = useCallback(async (p: Pick<Plano, 'id' | 'preco_mensal' | 'limite_usuarios' | 'ia_limite_mensal'>) => {
    const { error } = await supabase.from('planos').update({ preco_mensal: p.preco_mensal, limite_usuarios: p.limite_usuarios, ia_limite_mensal: p.ia_limite_mensal }).eq('id', p.id);
    if (error) { erroRPC('Não foi possível salvar o plano.', error); return false; }
    setPlanos((l) => l.map((x) => (x.id === p.id ? { ...x, ...p } : x)));
    toast.success('Plano salvo. Vale para as próximas faturas.');
    return true;
  }, [supabase]);

  /** Plano (com o limite de IA dele), preço combinado, vencimento, subdomínio e validade de uma empresa. */
  const salvarCobranca = useCallback(async (emp: EmpresaAdmin, d: { plano: string; preco_mensal: number | null; dia_vencimento: number; subdominio: string | null; valido_ate: string | null }) => {
    if (d.plano !== emp.plano) {
      const { error } = await supabase.rpc('trocar_plano', { p_empresa: emp.id, p_plano: d.plano });
      if (error) { erroRPC('Não foi possível trocar o plano.', error); return false; }
    }
    const { error } = await supabase.from('empresas').update({ preco_mensal: d.preco_mensal, dia_vencimento: d.dia_vencimento, subdominio: d.subdominio, valido_ate: d.valido_ate }).eq('id', emp.id);
    if (error) {
      erroRPC(error.message.includes('empresas_subdominio_unico') ? 'Este subdomínio já é de outra empresa.' : error.message.includes('subdominio_ok') ? 'Subdomínio inválido: use 3 a 40 letras minúsculas, números ou hífen (sem começar ou terminar com hífen).' : 'Não foi possível salvar a cobrança.', error);
      await carregar();
      return false;
    }
    await carregar();
    toast.success(`Cobrança de ${emp.nome} atualizada.`);
    return true;
  }, [supabase, carregar]);

  const gerarFaturas = useCallback(async () => {
    const { data, error } = await supabase.rpc('gerar_faturas_mes', {});
    if (error) { erroRPC('Não foi possível gerar as faturas.', error); return; }
    await carregar();
    const n = Number(data) || 0;
    toast.success(n ? `${n} ${n === 1 ? 'fatura gerada' : 'faturas geradas'} para este mês.` : 'Todas as empresas com preço já têm a fatura deste mês.');
  }, [supabase, carregar]);

  const baixarFatura = useCallback(async (f: Fatura, forma: FormaPagamento, pagoEm: string, observacao: string) => {
    const { error } = await supabase.rpc('baixar_fatura', { p_fatura: f.id, p_forma: forma, p_pago_em: pagoEm, p_observacao: observacao || null });
    if (error) { erroRPC('Não foi possível dar baixa.', error); return false; }
    await carregar();
    toast.success('Pagamento registrado. A validade foi estendida.');
    return true;
  }, [supabase, carregar]);

  const cancelarFatura = useCallback(async (f: Fatura) => {
    const { error } = await supabase.rpc('cancelar_fatura', { p_fatura: f.id, p_observacao: null });
    if (error) { erroRPC('Não foi possível cancelar.', error); return; }
    await carregar();
    toast.success('Fatura cancelada.');
  }, [supabase, carregar]);

  return { carregando, email, nome, empresas, perfis, totalLeads, saude, usoIA, salvarLimiteIA, planos, faturas, salvarPlano, salvarCobranca, gerarFaturas, baixarFatura, cancelarFatura, checklist, sair, alternarStatus, criarEmpresa, aplicarTemplate, marcarItem, membros, salvarNome };
}

export type Dashboard = ReturnType<typeof useDashboard>;
