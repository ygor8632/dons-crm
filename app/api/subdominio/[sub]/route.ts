import { getSupabaseAdmin } from '@/utils/supabase/admin';
import { carregarMarcaApp } from '@/lib/app-marca';

/** Marca da empresa dona do subdomínio (para a tela de login). Inexistente ou suspensa: { id: null }. */
export async function GET(_req: Request, { params }: { params: Promise<{ sub: string }> }) {
  const { sub } = await params;
  const vazio = Response.json({ id: null }, { headers: { 'Cache-Control': 'public, max-age=60' } });
  if (!/^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/.test(sub)) return vazio;
  let admin;
  try { admin = getSupabaseAdmin(); } catch { return vazio; }
  const { data: id } = await admin.rpc('empresa_por_subdominio', { p_sub: sub });
  if (!id) return vazio;
  const m = await carregarMarcaApp(String(id));
  return Response.json(m.id ? { id: m.id, nome: m.nome, cor: m.cor, versao: m.versao } : { id: null }, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
