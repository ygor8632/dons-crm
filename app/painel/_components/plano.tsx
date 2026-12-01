'use client';

import { useState } from 'react';
import { AlertTriangle, ExternalLink, MessageCircle, Receipt } from 'lucide-react';
import { CardTitle, GlassCard, PageHeader } from '@/components/glass';
import { cn } from '@/lib/utils';
import type { Painel } from '../_lib/use-painel';
import type { FaturaEmpresa } from '../_lib/tipos';

const WHATSAPP_DONS = '5561981776025';
const DOMINIO_CLIENTES = 'crm.donstech.com.br';
const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR');
const mesBR = (iso: string) => { const t = new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1); };
const hojeBR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

export const faturaVencida = (f: FaturaEmpresa) => f.status === 'aberta' && f.vencimento < hojeBR();
export const linkFalarDons = (texto: string) => `https://wa.me/${WHATSAPP_DONS}?text=${encodeURIComponent(texto)}`;

function Barra({ usado, limite, rotulo }: { usado: number; limite: number | null; rotulo: string }) {
  if (limite == null) return <p className="text-xs text-muted-foreground">{usado} {rotulo} · sem limite</p>;
  const pct = Math.min(100, (usado / Math.max(1, limite)) * 100);
  return (
    <div className="space-y-1">
      <p className="flex justify-between text-xs"><span className="text-muted-foreground">{rotulo}</span><span className="tabular font-medium">{usado} de {limite}</span></p>
      <span className="block h-1.5 overflow-hidden rounded-full bg-chart-muted" role="progressbar" aria-label={`${rotulo}: ${usado} de ${limite}`} aria-valuenow={usado} aria-valuemin={0} aria-valuemax={limite}>
        <span className={cn('block h-full rounded-full', pct >= 100 ? 'bg-destructive' : pct >= 80 ? 'bg-amber-500' : 'bg-brand')} style={{ width: `${pct}%` }} />
      </span>
    </div>
  );
}

/** Configurações › Plano (administrador): plano, uso, valor, validade, endereço próprio e faturas. */
export function PlanoEmpresa({ crm }: { crm: Painel }) {
  const { plano, faturas } = crm.cobranca;
  const [agora] = useState(() => Date.now());
  const emp = crm.empresa;
  const usuarios = crm.equipe.length;
  const preco = emp?.preco_mensal != null ? Number(emp.preco_mensal) : plano?.preco_mensal ?? null;
  const validade = emp?.valido_ate ? new Date(emp.valido_ate) : null;
  const diasValidade = validade ? Math.ceil((validade.getTime() - agora) / 864e5) : null;
  const vencidas = faturas.filter(faturaVencida);
  const mensagem = `Olá! Sou da ${emp?.nome ?? 'minha empresa'} e quero conversar sobre o plano do CRM (hoje: ${plano?.nome ?? '—'}).`;

  return (
    <div className="space-y-5">
      <PageHeader titulo="Plano" subtitulo="Seu plano, o que está usando e as faturas. Para mudar de plano ou de forma de pagamento, fale com a Dons." />

      {vencidas.length > 0 && (
        <p role="alert" className="flex max-w-3xl items-start gap-2 rounded-2xl bg-destructive/10 px-4 py-3 text-[13px] text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{vencidas.length === 1 ? `A fatura de ${mesBR(vencidas[0].competencia)} venceu em ${dataBR(vencidas[0].vencimento)}.` : `${vencidas.length} faturas estão vencidas.`} Se já pagou, envie o comprovante para a Dons.</span>
        </p>
      )}

      <GlassCard className="max-w-3xl space-y-4">
        <CardTitle
          titulo={plano ? `Plano ${plano.nome}` : 'Plano'}
          descricao={emp?.plano === 'trial' ? 'Período de teste' : preco ? `${moeda(preco)} por mês, vencendo todo dia ${emp?.dia_vencimento ?? 10}` : 'Valor combinado com a Dons'}
          acao={<a href={linkFalarDons(mensagem)} target="_blank" rel="noopener" className="inline-flex h-8 items-center gap-1.5 rounded-full border border-glass-border bg-pill-active/70 px-3 text-xs font-medium hover:bg-pill-active dark:bg-white/8"><MessageCircle className="size-3.5" aria-hidden /> Mudar de plano</a>}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Barra usado={usuarios} limite={plano?.limite_usuarios ?? null} rotulo="Usuários" />
          {crm.usoIA && <Barra usado={crm.usoIA.usados} limite={crm.usoIA.limite || null} rotulo="Resumos de IA no mês" />}
        </div>
        <dl className="grid gap-3 text-[13px] sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Acesso válido até</dt>
            <dd className={cn('font-medium', diasValidade != null && diasValidade < 0 && 'text-destructive')}>
              {validade ? validade.toLocaleDateString('pt-BR') : 'Sem data de término'}
              {diasValidade != null && diasValidade >= 0 && diasValidade <= 7 && <span className="ml-1 text-xs font-normal text-amber-700 dark:text-amber-400">(em {diasValidade} {diasValidade === 1 ? 'dia' : 'dias'})</span>}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Endereço da equipe</dt>
            <dd className="font-medium">
              {emp?.subdominio
                ? <a href={`https://${emp.subdominio}.${DOMINIO_CLIENTES}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1 font-mono text-xs underline underline-offset-4">{emp.subdominio}.{DOMINIO_CLIENTES} <ExternalLink className="size-3" aria-hidden /></a>
                : <span className="text-xs font-normal text-muted-foreground">Peça à Dons um endereço próprio (ex.: suaempresa.{DOMINIO_CLIENTES})</span>}
            </dd>
          </div>
        </dl>
        {plano?.limite_usuarios != null && usuarios >= plano.limite_usuarios && (
          <p className="rounded-xl bg-amber-500/12 px-3 py-2.5 text-xs text-amber-900 dark:text-amber-200">Você chegou ao limite de usuários do plano. Para convidar mais gente, fale com a Dons sobre mudar de plano.</p>
        )}
      </GlassCard>

      <GlassCard className="max-w-3xl">
        <CardTitle titulo="Faturas" descricao="Geradas no dia 1. A Dons registra o pagamento e a validade se estende sozinha." />
        {faturas.length === 0 ? (
          <p className="mt-3 flex items-center gap-2 rounded-xl bg-pill-active/50 px-3 py-3 text-xs text-muted-foreground dark:bg-white/6"><Receipt className="size-3.5" aria-hidden /> Nenhuma fatura ainda.</p>
        ) : (
          <ul className="mt-3 divide-y divide-border/60">
            {faturas.map((f) => {
              const vencida = faturaVencida(f);
              return (
                <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-[13px]">
                  <span className="min-w-0 flex-1">{mesBR(f.competencia)}</span>
                  <span className="tabular w-24 text-right">{moeda(f.valor)}</span>
                  <span className="w-36 text-xs text-muted-foreground">{f.status === 'paga' && f.pago_em ? `Pago em ${dataBR(f.pago_em)}` : `Vence em ${dataBR(f.vencimento)}`}</span>
                  <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold',
                    f.status === 'paga' ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300' : vencida ? 'bg-destructive/12 text-destructive' : 'bg-amber-500/14 text-amber-800 dark:text-amber-300')}>
                    {f.status === 'paga' ? 'Paga' : vencida ? 'Vencida' : 'Em aberto'}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {faturas.some((f) => f.status === 'aberta') && (
          <a href={linkFalarDons(`Olá! Sou da ${emp?.nome ?? 'minha empresa'} e quero os dados para pagar a fatura do CRM.`)} target="_blank" rel="noopener" className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium underline underline-offset-4">
            <MessageCircle className="size-3.5" aria-hidden /> Pedir Pix ou boleto à Dons
          </a>
        )}
      </GlassCard>
    </div>
  );
}
