'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, Check, CircleCheck, ExternalLink, FilePlus2, Loader2, Receipt, Wallet } from 'lucide-react';
import { CardTitle, EmptyState, GlassCard, PageHeader, Segmented, StatCard } from '@/components/glass';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { HoldToDeleteButton } from '@/components/microkit/hold-to-delete-button';
import { cn } from '@/lib/utils';
import { DOMINIO_CLIENTES, faturaVencida, hojeBR, rotuloPlano, type Dashboard, type EmpresaAdmin, type Fatura, type FormaPagamento, type Plano } from '../_lib/use-dashboard';

const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR');
const mesBR = (iso: string) => { const t = new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('.', ''); return t.charAt(0).toUpperCase() + t.slice(1); };
const FORMAS: { id: FormaPagamento; label: string }[] = [
  { id: 'pix', label: 'Pix' }, { id: 'boleto', label: 'Boleto' }, { id: 'cartao', label: 'Cartão' }, { id: 'transferencia', label: 'Transferência' }, { id: 'outro', label: 'Outro' },
];
const SELECT = 'h-10 w-full appearance-none rounded-xl border border-input bg-pill-active/55 px-3 text-[13px] dark:bg-white/6';

/** Preço que vale para a empresa: o combinado ou o do plano. */
export function precoDaEmpresa(dash: Dashboard, e: EmpresaAdmin) {
  if (e.preco_mensal != null) return Number(e.preco_mensal);
  return dash.planos.find((p) => p.id === e.plano)?.preco_mensal ?? null;
}

function SeloFatura({ f }: { f: Fatura }) {
  const vencida = faturaVencida(f);
  const [rotulo, classe] = f.status === 'paga' ? ['Paga', 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300']
    : f.status === 'cancelada' ? ['Cancelada', 'bg-muted text-muted-foreground']
      : vencida ? ['Vencida', 'bg-destructive/12 text-destructive'] : ['Em aberto', 'bg-amber-500/14 text-amber-800 dark:text-amber-300'];
  return <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold', classe)}>{rotulo}</span>;
}

/* ---------------- Faturas ---------------- */

type Filtro = 'abertas' | 'vencidas' | 'pagas' | 'todas';

export function FaturasAdmin({ dash }: { dash: Dashboard }) {
  const [filtro, setFiltro] = useState<Filtro>('abertas');
  const [baixando, setBaixando] = useState<Fatura | null>(null);
  const [gerando, setGerando] = useState(false);
  const hoje = hojeBR();
  const mesAtual = hoje.slice(0, 7);
  const nome = (id: string) => dash.empresas.find((e) => e.id === id)?.nome ?? 'Empresa removida';

  const mrr = useMemo(() => dash.empresas.filter((e) => e.ativo && e.plano !== 'trial').reduce((s, e) => s + (precoDaEmpresa(dash, e) ?? 0), 0), [dash]);
  const doMes = dash.faturas.filter((f) => f.competencia.slice(0, 7) === mesAtual && f.status !== 'cancelada');
  const recebidoMes = dash.faturas.filter((f) => f.status === 'paga' && (f.pago_em ?? '').slice(0, 7) === mesAtual).reduce((s, f) => s + f.valor, 0);
  const vencidas = dash.faturas.filter(faturaVencida);
  const semPreco = dash.empresas.filter((e) => e.ativo && e.plano !== 'trial' && !(precoDaEmpresa(dash, e) ?? 0));

  const lista = dash.faturas.filter((f) => filtro === 'todas' || (filtro === 'pagas' ? f.status === 'paga' : filtro === 'vencidas' ? faturaVencida(f) : f.status === 'aberta'))
    .sort((a, b) => (filtro === 'pagas' ? (b.pago_em ?? '').localeCompare(a.pago_em ?? '') : a.vencimento.localeCompare(b.vencimento)));

  const gerar = async () => { setGerando(true); await dash.gerarFaturas(); setGerando(false); };

  return (
    <div className="space-y-6">
      <PageHeader
        titulo="Faturas"
        subtitulo="Geradas sozinhas no dia 1 para quem tem plano pago. Registre o pagamento aqui: a validade do cliente se estende até o próximo vencimento + 5 dias."
        acoes={<Button onClick={gerar} disabled={gerando}>{gerando ? <Loader2 className="animate-spin" /> : <FilePlus2 />} Gerar faturas deste mês</Button>}
      />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 [&>*]:min-w-0">
        <StatCard rotulo="Receita mensal (MRR)" icone={Wallet} valor={moeda(mrr)} legenda="clientes ativos com plano pago" />
        <StatCard rotulo="A receber no mês" icone={Receipt} valor={moeda(doMes.filter((f) => f.status === 'aberta').reduce((s, f) => s + f.valor, 0))} legenda={`${doMes.filter((f) => f.status === 'aberta').length} em aberto`} />
        <StatCard rotulo="Recebido no mês" icone={CircleCheck} valor={moeda(recebidoMes)} legenda="pela data do pagamento" />
        <StatCard rotulo="Vencidas" icone={AlertTriangle} valor={vencidas.length} legenda={vencidas.length ? moeda(vencidas.reduce((s, f) => s + f.valor, 0)) : 'nada atrasado'} />
      </div>
      {semPreco.length > 0 && (
        <p className="rounded-2xl bg-amber-500/12 px-4 py-3 text-[13px] text-amber-900 dark:text-amber-200">
          <b className="font-semibold">Sem preço definido, não recebem fatura:</b> {semPreco.map((e) => e.nome).join(', ')}. Defina o preço do plano em Planos e preços ou um preço combinado em Clientes › Cobrança.
        </p>
      )}
      <GlassCard className="p-2 sm:p-3">
        <div className="px-2 pt-1 pb-3">
          <Segmented<Filtro> rotulo="Filtrar faturas" valor={filtro} aoMudar={setFiltro}
            opcoes={[{ id: 'abertas', label: 'Em aberto' }, { id: 'vencidas', label: `Vencidas${vencidas.length ? ` (${vencidas.length})` : ''}` }, { id: 'pagas', label: 'Pagas' }, { id: 'todas', label: 'Todas' }]} />
        </div>
        {lista.length === 0 ? (
          <EmptyState icone={Receipt} titulo={filtro === 'vencidas' ? 'Nada vencido' : 'Nenhuma fatura aqui'} texto={filtro === 'abertas' ? 'As faturas do mês aparecem aqui no dia 1, ou quando você toca em Gerar faturas deste mês.' : 'Mude o filtro para ver as outras.'} />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[13px]">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  {['Cliente', 'Mês', 'Valor', 'Vencimento', 'Situação', ''].map((h, i) => (
                    <th key={i} className={cn('bg-pill-active/55 px-3 py-2.5 font-medium dark:bg-white/5', i === 0 && 'rounded-l-xl', i === 5 && 'rounded-r-xl', (i === 2) && 'text-right')}>{h || <span className="sr-only">Ações</span>}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular">
                {lista.map((f) => (
                  <tr key={f.id} className="border-b border-border/60 last:border-0">
                    <td className="max-w-[240px] px-3 py-3"><span className="block truncate font-medium">{nome(f.empresa_id)}</span><span className="text-xs text-muted-foreground">{rotuloPlano(f.plano)}</span></td>
                    <td className="px-3 py-3">{mesBR(f.competencia)}</td>
                    <td className="px-3 py-3 text-right">{moeda(f.valor)}</td>
                    <td className="px-3 py-3">{dataBR(f.vencimento)}</td>
                    <td className="px-3 py-3">
                      <SeloFatura f={f} />
                      {f.status === 'paga' && f.pago_em && <span className="block text-xs text-muted-foreground">em {dataBR(f.pago_em)}{f.forma ? ` · ${FORMAS.find((x) => x.id === f.forma)?.label}` : ''}</span>}
                    </td>
                    <td className="px-3 py-3 text-right">
                      {f.status === 'aberta' && (
                        <div className="flex items-center justify-end gap-2">
                          <Button size="xs" onClick={() => setBaixando(f)}><Check /> Registrar pagamento</Button>
                          <HoldToDeleteButton rotulo="Cancelar" rotuloFeito="Cancelada" descricao={`fatura de ${nome(f.empresa_id)}`} aoConfirmar={() => dash.cancelarFatura(f)} />
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>
      <BaixaDialog dash={dash} fatura={baixando} nome={baixando ? nome(baixando.empresa_id) : ''} aoFechar={() => setBaixando(null)} />
    </div>
  );
}

function BaixaDialog({ dash, fatura, nome, aoFechar }: { dash: Dashboard; fatura: Fatura | null; nome: string; aoFechar: () => void }) {
  const [forma, setForma] = useState<FormaPagamento>('pix');
  const [pagoEm, setPagoEm] = useState(hojeBR());
  const [obs, setObs] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [ultima, setUltima] = useState<string | null>(null);
  if ((fatura?.id ?? null) !== ultima) { setUltima(fatura?.id ?? null); setForma('pix'); setPagoEm(hojeBR()); setObs(''); }

  const confirmar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fatura) return;
    setSalvando(true);
    const ok = await dash.baixarFatura(fatura, forma, pagoEm, obs.trim());
    setSalvando(false);
    if (ok) aoFechar();
  };

  return (
    <Dialog open={!!fatura} onOpenChange={(v) => !v && aoFechar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Registrar pagamento</DialogTitle>
          <DialogDescription>{fatura ? `${nome} · ${mesBR(fatura.competencia)} · ${moeda(fatura.valor)}` : ''}</DialogDescription>
        </DialogHeader>
        <form onSubmit={confirmar} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="bx-forma">Forma</Label>
              <select id="bx-forma" className={SELECT} value={forma} onChange={(e) => setForma(e.target.value as FormaPagamento)}>
                {FORMAS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bx-data">Pago em</Label>
              <Input id="bx-data" type="date" value={pagoEm} max={hojeBR()} onChange={(e) => setPagoEm(e.target.value)} required />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bx-obs">Observação (opcional)</Label>
            <Input id="bx-obs" value={obs} maxLength={300} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: comprovante no e-mail" />
          </div>
          {fatura && <p className="text-xs text-muted-foreground">A validade do cliente passa para {dataBR(new Date(new Date(`${fatura.vencimento}T12:00:00`).setMonth(new Date(`${fatura.vencimento}T12:00:00`).getMonth() + 1) + 5 * 864e5).toISOString())} (se for maior que a atual).</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={aoFechar}>Voltar</Button>
            <Button type="submit" disabled={salvando || !pagoEm}>{salvando ? <Loader2 className="animate-spin" /> : <Check />} Confirmar pagamento</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------- Planos e preços ---------------- */

export function PlanosPrecos({ dash }: { dash: Dashboard }) {
  return (
    <div className="space-y-6">
      <PageHeader titulo="Planos e preços" subtitulo="Preço por empresa, com limite de usuários. Em branco: sob consulta (preço combinado por cliente) ou sem limite. Vale para as próximas faturas." />
      <div className="grid gap-4 lg:grid-cols-2">
        {dash.planos.map((p) => <CartaoPlano key={p.id} dash={dash} plano={p} />)}
      </div>
    </div>
  );
}

function CartaoPlano({ dash, plano }: { dash: Dashboard; plano: Plano }) {
  const [preco, setPreco] = useState(plano.preco_mensal == null ? '' : String(plano.preco_mensal).replace('.', ','));
  const [usuarios, setUsuarios] = useState(plano.limite_usuarios == null ? '' : String(plano.limite_usuarios));
  const [ia, setIa] = useState(String(plano.ia_limite_mensal));
  const [salvando, setSalvando] = useState(false);
  const clientes = dash.empresas.filter((e) => e.plano === plano.id && e.ativo).length;

  const precoNum = preco.trim() === '' ? null : Number(preco.replace(/\./g, '').replace(',', '.'));
  const usuariosNum = usuarios.trim() === '' ? null : Number(usuarios);
  const iaNum = Number(ia);
  const valido = (precoNum === null || (Number.isFinite(precoNum) && precoNum >= 0 && precoNum <= 1e6))
    && (usuariosNum === null || (Number.isInteger(usuariosNum) && usuariosNum >= 1 && usuariosNum <= 10000))
    && Number.isInteger(iaNum) && iaNum >= 0 && iaNum <= 100000;
  const mudou = precoNum !== plano.preco_mensal || usuariosNum !== plano.limite_usuarios || iaNum !== plano.ia_limite_mensal;

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valido || !mudou) return;
    setSalvando(true);
    await dash.salvarPlano({ id: plano.id, preco_mensal: precoNum, limite_usuarios: usuariosNum, ia_limite_mensal: iaNum });
    setSalvando(false);
  };

  return (
    <GlassCard>
      <form onSubmit={salvar} className="space-y-4">
        <CardTitle titulo={plano.nome} descricao={`${clientes} ${clientes === 1 ? 'cliente ativo' : 'clientes ativos'}${plano.id === 'trial' ? ' · sem fatura' : ''}`} />
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor={`pl-preco-${plano.id}`}>Preço/mês (R$)</Label>
            <Input id={`pl-preco-${plano.id}`} inputMode="decimal" value={preco} onChange={(e) => setPreco(e.target.value.replace(/[^0-9.,]/g, ''))} placeholder="Sob consulta" disabled={plano.id === 'trial'} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`pl-usu-${plano.id}`}>Usuários</Label>
            <Input id={`pl-usu-${plano.id}`} inputMode="numeric" value={usuarios} onChange={(e) => setUsuarios(e.target.value.replace(/\D/g, ''))} placeholder="Sem limite" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`pl-ia-${plano.id}`}>Resumos de IA/mês</Label>
            <Input id={`pl-ia-${plano.id}`} inputMode="numeric" value={ia} onChange={(e) => setIa(e.target.value.replace(/\D/g, ''))} />
          </div>
        </div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">{!valido ? 'Confira os valores.' : 'O limite de IA vale para quem entrar ou trocar de plano.'}</p>
          <Button type="submit" size="sm" disabled={!valido || !mudou || salvando}>{salvando ? <Loader2 className="animate-spin" /> : <Check />} Salvar</Button>
        </div>
      </form>
    </GlassCard>
  );
}

/* ---------------- Cobrança de uma empresa ---------------- */

export function CobrancaDialog({ dash, empresa, aoFechar }: { dash: Dashboard; empresa: EmpresaAdmin | null; aoFechar: () => void }) {
  const [plano, setPlano] = useState('');
  const [preco, setPreco] = useState('');
  const [dia, setDia] = useState('10');
  const [sub, setSub] = useState('');
  const [validade, setValidade] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [ultima, setUltima] = useState<string | null>(null);
  if ((empresa?.id ?? null) !== ultima) {
    setUltima(empresa?.id ?? null);
    if (empresa) {
      setPlano(empresa.plano ?? 'trial');
      setPreco(empresa.preco_mensal == null ? '' : String(empresa.preco_mensal).replace('.', ','));
      setDia(String(empresa.dia_vencimento ?? 10));
      setSub(empresa.subdominio ?? '');
      setValidade(empresa.valido_ate ? new Date(empresa.valido_ate).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) : '');
    }
  }
  if (!empresa) return null;

  const planoSel = dash.planos.find((p) => p.id === plano);
  const precoNum = preco.trim() === '' ? null : Number(preco.replace(/\./g, '').replace(',', '.'));
  const diaNum = Number(dia);
  const subOk = sub === '' || /^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/.test(sub);
  const membros = dash.membros(empresa.id);
  const acimaDoLimite = planoSel?.limite_usuarios != null && membros > planoSel.limite_usuarios;
  const valido = !!planoSel && (precoNum === null || (Number.isFinite(precoNum) && precoNum >= 0)) && Number.isInteger(diaNum) && diaNum >= 1 && diaNum <= 28 && subOk;
  const precoFinal = precoNum ?? planoSel?.preco_mensal ?? null;

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valido) return;
    setSalvando(true);
    const ok = await dash.salvarCobranca(empresa, {
      plano, preco_mensal: precoNum, dia_vencimento: diaNum, subdominio: sub || null,
      valido_ate: validade ? new Date(`${validade}T23:59:00-03:00`).toISOString() : null,
    });
    setSalvando(false);
    if (ok) aoFechar();
  };

  return (
    <Dialog open onOpenChange={(v) => !v && aoFechar()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Cobrança de {empresa.nome}</DialogTitle>
          <DialogDescription>Plano, valor, vencimento, validade e endereço próprio.</DialogDescription>
        </DialogHeader>
        <form onSubmit={salvar} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cb-plano">Plano</Label>
              <select id="cb-plano" className={SELECT} value={plano} onChange={(e) => setPlano(e.target.value)}>
                {dash.planos.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.preco_mensal != null && p.id !== 'trial' ? ` · ${moeda(p.preco_mensal)}` : ''}{p.limite_usuarios ? ` · até ${p.limite_usuarios} usuários` : ''}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cb-preco">Preço combinado (R$/mês)</Label>
              <Input id="cb-preco" inputMode="decimal" value={preco} onChange={(e) => setPreco(e.target.value.replace(/[^0-9.,]/g, ''))} placeholder={planoSel?.preco_mensal != null ? `Do plano: ${moeda(planoSel.preco_mensal)}` : 'Sob consulta'} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cb-dia">Dia do vencimento</Label>
              <Input id="cb-dia" inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value.replace(/\D/g, '').slice(0, 2))} aria-invalid={!(diaNum >= 1 && diaNum <= 28)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cb-validade">Acesso válido até</Label>
              <Input id="cb-validade" type="date" value={validade} onChange={(e) => setValidade(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cb-sub">Subdomínio</Label>
            <div className="flex items-center gap-2">
              <Input id="cb-sub" value={sub} maxLength={40} onChange={(e) => setSub(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} placeholder="studiofit" aria-invalid={!subOk} aria-describedby="cb-sub-ajuda" className="font-mono text-xs" />
              <span className="shrink-0 font-mono text-xs text-muted-foreground">.{DOMINIO_CLIENTES}</span>
            </div>
            <p id="cb-sub-ajuda" className={cn('text-xs', subOk ? 'text-muted-foreground' : 'text-destructive')}>
              {subOk ? <>A equipe entra por <span className="font-mono text-foreground">{sub || 'nome'}.{DOMINIO_CLIENTES}</span>, já com a marca da empresa. Depois de salvar, o endereço precisa ser ativado na Hostinger (veja a ajuda).</> : 'Use 3 a 40 letras minúsculas, números ou hífen, sem começar ou terminar com hífen.'}
            </p>
            {empresa.subdominio && empresa.subdominio === sub && (
              <a href={`https://${sub}.${DOMINIO_CLIENTES}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4">Abrir {sub}.{DOMINIO_CLIENTES} <ExternalLink className="size-3" aria-hidden /></a>
            )}
          </div>
          <div className="rounded-xl bg-pill-active/55 px-3 py-2.5 text-xs dark:bg-white/6">
            {plano === 'trial' ? 'Trial não gera fatura.' : precoFinal ? <>Próximas faturas: <b className="font-semibold text-foreground">{moeda(precoFinal)}</b>, vencendo todo dia {diaNum || '—'}.</> : 'Sem preço: defina o preço do plano ou um preço combinado para gerar faturas.'}
            {acimaDoLimite && <span className="mt-1 block text-destructive">A empresa já tem {membros} usuários, acima do limite de {planoSel!.limite_usuarios} deste plano. Ninguém é removido, mas novos convites ficam bloqueados.</span>}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={aoFechar}>Voltar</Button>
            <Button type="submit" disabled={!valido || salvando}>{salvando ? <Loader2 className="animate-spin" /> : <Check />} Salvar</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
