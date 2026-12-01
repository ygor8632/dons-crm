'use client';

import { useEffect, useState } from 'react';
import { AlarmClock, AlertTriangle, CalendarPlus, Check, Copy, Loader2, MessageCircle, RefreshCw, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { Painel } from '../_lib/use-painel';
import type { AcaoIA, Lead, LeadIA } from '../_lib/tipos';
import { formatarDataHora, linkWhatsApp } from '../_lib/util';

const ACAO: Record<AcaoIA, string> = {
  whatsapp: 'Mandar WhatsApp', ligacao: 'Ligar', email: 'Mandar e-mail', reuniao: 'Marcar reunião', proposta: 'Enviar proposta', aguardar: 'Aguardar',
};
const TEMPERATURA = {
  quente: { rotulo: 'Quente', classe: 'bg-destructive/12 text-destructive' },
  morno: { rotulo: 'Morno', classe: 'bg-amber-500/14 text-amber-800 dark:text-amber-300' },
  frio: { rotulo: 'Frio', classe: 'bg-sky-500/14 text-sky-800 dark:text-sky-300' },
} as const;

function quandoTexto(dias: number) {
  if (dias <= 0) return 'hoje';
  if (dias === 1) return 'amanhã';
  return `em ${dias} dias`;
}

/** Aba "IA" da ficha: resumo do lead, próximo passo sugerido e rascunho de WhatsApp. */
export function ResumoIA({ crm, lead }: { crm: Painel; lead: Lead }) {
  const [ia, setIa] = useState<LeadIA | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [gerando, setGerando] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [agendado, setAgendado] = useState(false);

  const gerar = async () => {
    setGerando(true);
    const r = await crm.gerarIA(lead.id);
    setGerando(false);
    if (r) { setIa(r); setAgendado(false); }
  };

  useEffect(() => {
    let vivo = true;
    void crm.carregarIA(lead.id).then((r) => {
      if (!vivo) return;
      setIa(r); setCarregando(false);
    });
    return () => { vivo = false; };
  }, [lead.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const uso = crm.usoIA;
  const esgotado = !!uso && (uso.limite <= 0 || uso.usados >= uso.limite);
  const linhaUso = uso ? (uso.limite <= 0 ? 'A IA está desligada para esta empresa.' : `${uso.usados} de ${uso.limite} resumos usados este mês`) : null;

  const agendar = async () => {
    if (!ia) return;
    const quando = new Date();
    quando.setDate(quando.getDate() + Math.max(0, ia.proximo_passo.em_dias));
    quando.setHours(ia.proximo_passo.em_dias <= 0 ? Math.min(23, quando.getHours() + 2) : 10, 0, 0, 0);
    await crm.agendar(lead.id, `${ACAO[ia.proximo_passo.acao]}: ${ia.proximo_passo.descricao}`.slice(0, 200), quando);
    setAgendado(true);
  };

  const copiar = async () => {
    if (!ia?.mensagem) return;
    try { await navigator.clipboard.writeText(ia.mensagem); setCopiado(true); setTimeout(() => setCopiado(false), 1600); }
    catch { toast.error('Não foi possível copiar.'); }
  };

  if (carregando) return <div className="grid h-32 place-items-center"><Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Carregando" /></div>;

  if (!ia) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl bg-pill-active/45 px-5 py-8 text-center dark:bg-white/5">
        <span className="grid size-11 place-items-center rounded-full bg-brand/12" aria-hidden><Sparkles className="size-5 text-brand" /></span>
        <div>
          <p className="text-sm font-semibold">Resumo e próximo passo com IA</p>
          <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">A IA lê as anotações, o histórico, os follow-ups e a conversa do WhatsApp deste lead e sugere o que fazer agora, com uma mensagem pronta.</p>
        </div>
        <Button onClick={gerar} disabled={gerando || esgotado}>{gerando ? <Loader2 className="animate-spin" /> : <Sparkles />} {gerando ? 'Lendo o histórico…' : 'Resumir e sugerir'}</Button>
        {linhaUso && <p className={cn('text-[11px]', esgotado ? 'text-destructive' : 'text-muted-foreground')}>{esgotado && uso && uso.limite > 0 ? 'O limite do mês acabou. Ele renova no dia 1.' : linhaUso}</p>}
      </div>
    );
  }

  const t = TEMPERATURA[ia.proximo_passo.temperatura] ?? TEMPERATURA.morno;
  return (
    <div className="space-y-4" aria-busy={gerando}>
      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <h3 className="flex items-center gap-1.5 text-[13px] font-semibold"><Sparkles className="size-3.5 text-brand" aria-hidden /> Resumo</h3>
          <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', t.classe)}>{t.rotulo}</span>
        </div>
        <p className="text-[13px] leading-relaxed">{ia.resumo}</p>
      </section>

      {ia.alerta && (
        <p className="flex items-start gap-2 rounded-xl bg-amber-500/12 px-3 py-2.5 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {ia.alerta}
        </p>
      )}

      <section className="space-y-2 rounded-2xl bg-pill-active/45 p-3.5 dark:bg-white/5">
        <h3 className="flex items-center gap-1.5 text-[13px] font-semibold"><AlarmClock className="size-3.5" aria-hidden /> Próximo passo: {ACAO[ia.proximo_passo.acao]} {quandoTexto(ia.proximo_passo.em_dias)}</h3>
        <p className="text-[13px] text-muted-foreground">{ia.proximo_passo.descricao}</p>
        {ia.proximo_passo.acao !== 'aguardar' || ia.proximo_passo.em_dias > 0 ? (
          <Button size="sm" variant="outline" onClick={agendar} disabled={agendado}>{agendado ? <Check /> : <CalendarPlus />} {agendado ? 'Follow-up agendado' : 'Agendar como follow-up'}</Button>
        ) : null}
      </section>

      {ia.mensagem && (
        <section className="space-y-2">
          <h3 className="flex items-center gap-1.5 text-[13px] font-semibold"><MessageCircle className="size-3.5" aria-hidden /> Mensagem sugerida</h3>
          <p className="rounded-2xl rounded-bl-md bg-pill-active/70 px-3.5 py-2.5 text-[13px] whitespace-pre-wrap dark:bg-white/8">{ia.mensagem}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={copiar}>{copiado ? <Check /> : <Copy />} {copiado ? 'Copiada' : 'Copiar'}</Button>
            {lead.telefone && !lead.nao_contatar && (
              <Button size="sm" variant="outline" onClick={() => { window.open(linkWhatsApp(lead.telefone!, ia.mensagem!), '_blank', 'noopener'); crm.registrarWhatsApp(lead.id, 'Sugestão da IA'); }}>
                <MessageCircle /> Abrir no WhatsApp
              </Button>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">Revise antes de enviar: a IA pode errar.</p>
        </section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
        <p className="text-[11px] text-muted-foreground">Gerado em {formatarDataHora(ia.gerado_em)}{linhaUso ? ` · ${linhaUso}` : ''}</p>
        <Button size="sm" variant="ghost" onClick={gerar} disabled={gerando || esgotado} title={esgotado ? 'O limite do mês acabou' : 'Gera de novo com o que mudou (conta no limite do mês)'}>
          {gerando ? <Loader2 className="animate-spin" /> : <RefreshCw />} {gerando ? 'Atualizando…' : 'Atualizar'}
        </Button>
      </div>
    </div>
  );
}
