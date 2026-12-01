import { NextResponse, type NextRequest } from 'next/server';

/**
 * Subdomínio de cliente (studiofit.crm.donstech.com.br): a página inicial mostra
 * o login, que lê o subdomínio do endereço e aparece com a marca da empresa.
 * Rewrite (não redirect): o endereço continua o mesmo e não depende do host
 * interno atrás do proxy da Hostinger.
 */
const DOMINIO_CLIENTES = 'crm.donstech.com.br';
const SUB = /^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/;

export function proxy(request: NextRequest) {
  const host = (request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? '').toLowerCase().split(':')[0];
  if (!host.endsWith(`.${DOMINIO_CLIENTES}`)) return NextResponse.next();
  const sub = host.slice(0, -(DOMINIO_CLIENTES.length + 1));
  if (!SUB.test(sub)) return NextResponse.next();
  return NextResponse.rewrite(new URL('/login', request.url));
}

export const config = { matcher: '/' };
