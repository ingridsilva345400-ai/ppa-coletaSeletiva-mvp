-- Execute UMA vez, depois de schema.sql
alter table public.coletas add disponibilidade text, add distribuicao text, add valor text,
  add reservada_em timestamptz, add entrega_ok boolean not null default false, add recebimento_ok boolean not null default false;

create table public.mensagens (
  id bigint generated always as identity primary key,
  coleta_id uuid not null references public.coletas on delete cascade,
  catador uuid not null, -- separa a conversa de cada catador
  autor uuid not null default auth.uid(),
  texto text not null check (length(texto) between 1 and 500),
  criado_em timestamptz not null default now()
);
create table public.avaliacoes (
  coleta_id uuid primary key references public.coletas on delete cascade,
  catador uuid not null references public.profiles,
  nota int not null check (nota between 1 and 5), comentario text
);
create table public.feedback (
  id bigint generated always as identity primary key,
  autor uuid not null default auth.uid(), texto text not null check (length(texto) <= 1000),
  criado_em timestamptz not null default now()
);
create index on public.mensagens (coleta_id, catador);
create index on public.avaliacoes (catador);
alter table public.mensagens enable row level security;
alter table public.avaliacoes enable row level security;
alter table public.feedback enable row level security;

create policy ler on public.mensagens for select to authenticated using (
  catador = auth.uid() or exists (select 1 from public.coletas c where c.id = coleta_id and c.fornecedor = auth.uid()));
create policy enviar on public.mensagens for insert to authenticated with check (
  autor = auth.uid() and exists (select 1 from public.coletas c where c.id = coleta_id and c.catador = mensagens.catador
    and c.status in ('reservada','a_caminho') and auth.uid() in (c.fornecedor, c.catador)));
create policy ler on public.avaliacoes for select to authenticated using (
  catador = auth.uid() or exists (select 1 from public.coletas c where c.id = coleta_id and c.fornecedor = auth.uid()));
create policy avaliar on public.avaliacoes for insert to authenticated with check (
  exists (select 1 from public.coletas c where c.id = coleta_id and c.fornecedor = auth.uid()
    and c.catador = avaliacoes.catador and c.status = 'concluida'));
create policy enviar on public.feedback for insert to authenticated with check (autor = auth.uid());

create function public.nota_catador(p_id uuid) returns text language sql security definer set search_path = public as $$
  select coalesce(round(avg(nota), 1) || ' de 5 (' || count(*) || ' avaliações)', 'sem avaliações') from avaliacoes where catador = p_id;
$$;

-- Catador não apareceu em 2 horas: o anúncio volta ao mapa
create function public.expirar() returns void language sql security definer set search_path = public as $$
  update coletas set status = 'aberta', catador = null, reservada_em = null
  where status in ('reservada','a_caminho') and not entrega_ok and not recebimento_ok
    and reservada_em < now() - interval '2 hours';
$$;

create or replace function public.publicar(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare novo uuid;
begin
  if not exists (select 1 from profiles where id = auth.uid() and papel = 'fornecedor') then
    raise exception 'Entre como fornecedor para publicar';
  end if;
  insert into coletas (fornecedor, categoria, origem, volume, obs, foto, cidade, uf, lat, lng, disponibilidade, distribuicao, valor)
  values (auth.uid(), p->>'categoria', p->>'origem', p->>'volume', p->>'obs', p->>'foto', p->>'cidade', p->>'uf',
    round((p->>'lat')::numeric, 3), round((p->>'lng')::numeric, 3), p->>'disponibilidade', p->>'distribuicao', p->>'valor')
  returning id into novo;
  insert into coletas_local values (novo, (p->>'lat')::float8, (p->>'lng')::float8, (p->>'bairro') || ' - ' || (p->>'referencia'));
  return novo;
end $$;

create or replace function public.mudar_status(p_id uuid, p_acao text) returns void language plpgsql security definer set search_path = public as $$
begin
  perform expirar();
  if p_acao = 'aceitar' then
    update coletas set status = 'reservada', catador = auth.uid(), reservada_em = now()
    where id = p_id and status = 'aberta' and fornecedor <> auth.uid()
      and exists (select 1 from profiles where id = auth.uid() and papel = 'catador');
  elsif p_acao = 'caminho' then
    update coletas set status = 'a_caminho' where id = p_id and catador = auth.uid() and status = 'reservada';
  elsif p_acao = 'entregar' then
    update coletas set entrega_ok = true, status = case when recebimento_ok then 'concluida' else status end
    where id = p_id and fornecedor = auth.uid() and status in ('reservada','a_caminho');
  elsif p_acao = 'concluir' then
    update coletas set recebimento_ok = true, status = case when entrega_ok then 'concluida' else status end
    where id = p_id and catador = auth.uid() and status = 'a_caminho';
  elsif p_acao = 'desistir' then
    update coletas set status = 'aberta', catador = null, reservada_em = null, entrega_ok = false, recebimento_ok = false
    where id = p_id and catador = auth.uid() and status in ('reservada','a_caminho');
  elsif p_acao = 'cancelar' then
    update coletas set status = 'cancelada' where id = p_id and fornecedor = auth.uid() and status = 'aberta';
  end if;
  if not found then raise exception 'Esta coleta já foi pega ou mudou. Atualize a lista.'; end if;
end $$;

revoke execute on function public.nota_catador(uuid), public.expirar() from public, anon;
grant execute on function public.nota_catador(uuid), public.expirar() to authenticated;
alter publication supabase_realtime add table public.mensagens;
create extension if not exists pg_cron;
select cron.schedule('ppa-expirar', '*/5 * * * *', 'select public.expirar()');
