import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { CATEGORIAS, ORIGENS, CENTRO, BAIXO_SUL, GUIA } from './data.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const opcoes = l => l.map(x => `<option>${x}</option>`).join('');
const armazem = {
  getItem: k => localStorage.getItem(k) ?? sessionStorage.getItem(k),
  setItem: (k, v) => (localStorage.getItem('manter') === 'nao' ? sessionStorage : localStorage).setItem(k, v),
  removeItem: k => { localStorage.removeItem(k); sessionStorage.removeItem(k); }
};
const db = SUPABASE_URL ? supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth:{ storage:armazem } }) : null;
// Fonte única de verdade: sessão, perfil, escopo e dados.
const S = { user:null, perfil:null, escopo:localStorage.getItem('escopo') || 'valenca', coletas:[], canal:null, tela:'inicio' };
let eu_pos, chatAberta, mapa, pinos, ponto, marcaPonto, timer;

function avisar(msg){ $('#aviso').textContent = msg; clearTimeout(timer); timer = setTimeout(() => $('#aviso').textContent = '', 6000); }
function ok({ data, error }){ if (error) { avisar('Não deu certo: ' + error.message); throw error; } return data; }

async function notificar(msg){
  avisar(msg);
  if (window.Notification?.permission === 'granted') (await navigator.serviceWorker.ready).showNotification('PPA', { body:msg, icon:'icon.svg' });
}

const noEscopo = c => S.escopo === 'brasil' || (c.uf === 'BA' && (S.escopo === 'bahia' ||
  (S.escopo === 'baixosul' ? BAIXO_SUL.includes(c.cidade) : c.cidade === 'Valença')));

async function limpar(){
  if (S.canal) await db.removeChannel(S.canal);
  $('#janela').close(); chatAberta = eu_pos = null;
  Object.assign(S, { canal:null, coletas:[], perfil:null, user:null });
}

async function iniciar(){
  await limpar();
  S.user = (await db.auth.getSession()).data.session?.user || null;
  if (S.user) S.perfil = ok(await db.from('profiles').select('*').eq('id', S.user.id).maybeSingle());
  const m = S.user?.user_metadata;
  if (S.user && !S.perfil && m?.papel) S.perfil = ok(await db.from('profiles').upsert({ id:S.user.id, nome:m.nome, papel:m.papel }).select().single());
  if (S.perfil) {
    S.canal = db.channel('coletas-' + S.user.id)
      .on('postgres_changes', { event:'*', schema:'public', table:'coletas' }, mudou)
      .on('postgres_changes', { event:'INSERT', schema:'public', table:'mensagens' }, chegou)
      .subscribe(st => { if (st === 'SUBSCRIBED') carregar(); });
  }
  ir(S.perfil ? 'inicio' : 'entrar');
}

async function carregar(){
  if (!S.perfil) return;
  await db.rpc('expirar');
  S.avaliadas = new Set(ok(await db.from('avaliacoes').select('coleta_id')).map(a => a.coleta_id));
  S.coletas = ok(await db.from('coletas').select('*').order('criado_em', { ascending:false }).limit(200));
  if (S.tela === 'inicio') listar();
}

function mudou({ eventType, new:c }){
  if (S.perfil.papel === 'catador' && c.status === 'aberta' && perto(c)) notificar(`Coleta disponível: ${c.categoria} em ${c.cidade}`);
  if (c.fornecedor === S.user.id && eventType === 'UPDATE') notificar(`Sua coleta de ${c.categoria} agora está: ${c.status.replace('_',' ')}`);
  carregar();
}

// Com localização conhecida avisa num raio de 5 km; sem ela, pela abrangência.
function perto(c){ return eu_pos ? L.latLng(eu_pos).distanceTo([c.lat, c.lng]) <= 5000 : noEscopo(c); }

function chegou({ new:m }){
  if (chatAberta?.id === m.coleta_id) conversar(chatAberta);
  if (m.autor !== S.user.id) notificar('Nova mensagem sobre uma coleta.');
}

function janela(html){
  const j = $('#janela');
  j.innerHTML = html + '<button type="button" id="fechar">Fechar</button>';
  if (!j.open) j.showModal();
  $('#fechar').onclick = () => j.close();
  j.onclose = () => chatAberta = null;
}

async function conversar(c){
  const rascunho = $('#texto')?.value || '';
  chatAberta = c;
  const msgs = ok(await db.from('mensagens').select('*').eq('coleta_id', c.id).eq('catador', c.catador).order('id'));
  janela(`<h2>Conversa</h2>${msgs.map(m => `<p><b>${m.autor === S.user.id ? 'Você' : 'Outra pessoa'}:</b> ${esc(m.texto)}</p>`).join('') || '<p>Combine aqui o ponto de referência.</p>'}
    <input id="texto" maxlength="500" aria-label="Mensagem"><button class="cta" id="mandar">Enviar</button>`);
  $('#texto').value = rascunho;
  $('#mandar').onclick = async () => {
    const texto = $('#texto').value.trim(); if (!texto) return;
    ok(await db.from('mensagens').insert({ coleta_id:c.id, catador:c.catador, texto }));
    $('#texto').value = ''; conversar(c);
  };
}

function avaliar(c){
  janela(`<h2>Avaliar catador</h2><label>Estrelas<select id="nota">${[5,4,3,2,1].map(n => `<option value="${n}">${'★'.repeat(n)} (${n})</option>`).join('')}</select></label>
    <label>Comentário (opcional)<textarea id="coment"></textarea></label><button class="cta" id="salvar">Enviar avaliação</button>`);
  $('#salvar').onclick = async () => {
    ok(await db.from('avaliacoes').insert({ coleta_id:c.id, catador:c.catador, nota:+$('#nota').value, comentario:$('#coment').value }));
    avisar('Avaliação registrada!'); await carregar(); opiniao();
  };
}

function opiniao(){
  if (!S.perfil) return ir('entrar');
  janela('<h2>O que achou do app?</h2><textarea id="op" maxlength="1000" aria-label="Sua opinião"></textarea><button class="cta" id="mandarOp">Enviar opinião</button>');
  $('#mandarOp').onclick = async () => {
    const texto = $('#op').value.trim(); if (!texto) return;
    ok(await db.from('feedback').insert({ texto })); $('#janela').close(); avisar('Obrigado pela opinião!');
  };
}

function ir(tela){
  S.tela = tela; mapa?.remove(); mapa = null; ponto = null; marcaPonto = null;
  ({ inicio, entrar, publicar, catalogo, pesquisa })[tela]();
  scrollTo(0, 0);
}

function criarMapa(){
  mapa = L.map('mapa').setView(CENTRO, 13);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution:'© OpenStreetMap', maxZoom:19 }).addTo(mapa);
  pinos = L.layerGroup().addTo(mapa);
}

function inicio(){
  if (!S.perfil) return entrar();
  const cat = S.perfil.papel === 'catador';
  $('#tela').innerHTML = `<h1>Olá, ${esc(S.perfil.nome)}</h1>
    <button class="cta" id="principal">${cat ? 'Buscar coletas perto' : 'Publicar material'}</button>
    <button id="alertas">Ativar alertas</button>
    <div class="filtros"><select id="fc" aria-label="Categoria"><option value="">Todas as categorias</option>${opcoes(CATEGORIAS)}</select>
    <select id="fo" aria-label="Origem"><option value="">Todas as origens</option>${opcoes(ORIGENS)}</select></div>
    <div id="mapa"></div><div id="lista"></div>`;
  criarMapa();
  $('#fc').onchange = $('#fo').onchange = listar;
  $('#alertas').onclick = ativarAlertas;
  if (cat) db.rpc('nota_catador', { p_id:S.user.id }).then(({ data }) => data && $('#principal')?.insertAdjacentHTML('beforebegin', `<p>Sua nota: ${esc(data)}</p>`));
  $('#principal').onclick = () => cat ? localizar((lat, lng) => { eu_pos = [lat, lng]; mapa?.setView(eu_pos, 15); }) : ir('publicar');
  listar();
}

function listar(){
  if (!mapa) return;
  const eu = S.user.id, cat = S.perfil.papel === 'catador';
  const vis = S.coletas.filter(c => (cat ? c.catador === eu || (c.status === 'aberta' && noEscopo(c)) : c.fornecedor === eu)
    && (!$('#fc').value || c.categoria === $('#fc').value) && (!$('#fo').value || c.origem === $('#fo').value));
  pinos.clearLayers();
  vis.filter(c => !['concluida','cancelada'].includes(c.status)).forEach(c =>
    L.circleMarker([c.lat, c.lng], { radius:12, color:'#0f4d3f', fillColor: c.status === 'aberta' ? '#f4b400' : '#1565c0', fillOpacity:.9 })
      .bindPopup(`<b>${esc(c.categoria)}</b><br>${esc(c.volume)}`).addTo(pinos));
  const botao = (c, acao, texto) => `<button data-id="${c.id}" data-acao="${acao}">${texto}</button>`;
  const cartao = c => {
    const minha = c.catador === eu;
    let b = '';
    if (cat && c.status === 'aberta') b = botao(c,'aceitar','Aceitar coleta');
    if (minha && c.status === 'reservada') b = botao(c,'caminho','Estou a caminho') + botao(c,'desistir','Desistir');
    if (minha && c.status === 'a_caminho') b = (c.recebimento_ok ? '<p>Aguardando o fornecedor confirmar.</p>' : botao(c,'concluir','Confirmar recebimento')) + botao(c,'desistir','Desistir');
    if (c.fornecedor === eu && c.status === 'aberta') b = botao(c,'cancelar','Cancelar');
    if ((minha || c.fornecedor === eu) && ['reservada','a_caminho'].includes(c.status)) {
      if (!minha) b += (c.entrega_ok ? '<p>Aguardando o catador confirmar.</p>' : botao(c,'entregar','Confirmar entrega')) + botao(c,'nota','Ver nota do catador');
      b += botao(c,'local','Ver endereço e rota') + botao(c,'chat','Conversar');
    }
    if (c.fornecedor === eu && c.status === 'concluida' && !S.avaliadas?.has(c.id)) b = botao(c,'avaliar','Avaliar catador');
    return `<article><b>${esc(c.categoria)}</b> (${c.status.replace('_',' ')})<br>${esc(c.origem)}, ${esc(c.volume)}<br>${esc(c.cidade)}-${esc(c.uf)}
      <br>Disponível: ${esc(c.disponibilidade)}<br>${esc(c.distribuicao)}<br>${c.valor ? 'Remunerada: ' + esc(c.valor) : 'Doação'}
      ${c.obs ? `<br>Atenção: ${esc(c.obs)}` : ''}${c.foto ? `<br><img src="${esc(c.foto)}" alt="Foto do material">` : ''}<div>${b}</div></article>`;
  };
  $('#lista').innerHTML = vis.map(cartao).join('') || `<p>${cat ? 'Nenhuma coleta aberta aqui. Amplie a abrangência no topo ou deixe os alertas ligados.' : 'Você ainda não publicou. Toque em "Publicar material".'}</p>`;
  $('#lista').querySelectorAll('button').forEach(b => b.onclick = () => agir(b));
}

async function agir(b){
  const { id, acao } = b.dataset; b.disabled = true;
  const c = S.coletas.find(x => x.id === id);
  try {
    if (acao === 'chat' || acao === 'avaliar') { b.disabled = false; return acao === 'chat' ? conversar(c) : avaliar(c); }
    if (acao === 'nota') { b.outerHTML = `<p>Catador: ${esc(ok(await db.rpc('nota_catador', { p_id:c.catador })))}</p>`; return; }
    if (acao === 'local') {
      const l = ok(await db.from('coletas_local').select('*').eq('coleta_id', id).single());
      b.outerHTML = `<p>${esc(l.referencia)}</p><a class="botao" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${l.lat},${l.lng}">Abrir rota</a>`;
      return;
    }
    ok(await db.rpc('mudar_status', { p_id:id, p_acao:acao }));
    avisar('Feito!');
  } catch { b.disabled = false; }
  carregar();
}

function localizar(achou){
  const falhou = () => avisar('Sem localização. Busque pelo bairro ou toque no mapa.');
  if (!navigator.geolocation) return falhou();
  navigator.geolocation.getCurrentPosition(p => achou(p.coords.latitude, p.coords.longitude), falhou, { enableHighAccuracy:true, timeout:10000 });
}

async function ativarAlertas(){
  if (!window.Notification) return avisar('No iPhone: no Safari, toque em Compartilhar > Adicionar à Tela de Início e abra por lá.');
  const r = await Notification.requestPermission();
  avisar(r === 'granted' ? 'Alertas ligados enquanto o app estiver aberto.' : 'Alertas bloqueados. Libere nas configurações do navegador.');
}

function marcar(lat, lng){
  ponto = [lat, lng];
  marcaPonto?.remove();
  marcaPonto = L.marker(ponto).addTo(mapa);
  mapa.setView(ponto, 16);
}

const reduzir = arq => new Promise((res, rej) => {
  const img = new Image();
  img.onload = () => {
    const k = Math.min(1, 640 / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = img.width * k; c.height = img.height * k;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(img.src); res(c.toDataURL('image/jpeg', .6));
  };
  img.onerror = rej; img.src = URL.createObjectURL(arq);
});

function publicar(){
  if (!S.perfil) return entrar();
  const hoje = new Date().toLocaleDateString('sv');
  $('#tela').innerHTML = `<h1>Publicar material</h1><p>Separe e higienize o material antes de anunciar.</p><form id="f">
    <label>Categoria<select name="categoria">${opcoes(CATEGORIAS)}</select></label>
    <label>Origem<select name="origem">${opcoes(ORIGENS)}</select></label>
    <label>Volume ou peso<input name="volume" required placeholder="Ex.: 3 sacos, 10 kg"></label>
    <label><input type="checkbox" required style="width:auto;min-height:0"> Separei e higienizei o material</label>
    <label>Cuidados<textarea name="obs" placeholder="Ex.: há vidro quebrado"></textarea></label>
    <label>Foto do material (sem rostos ou documentos)<input type="file" name="arq" accept="image/*" required></label>
    <label>Dia<input type="date" name="dia" min="${hoje}" required></label>
    <label>Horários<input name="horario" required placeholder="Ex.: 8h às 12h"></label>
    <label>Distribuição<select name="distribuicao">${opcoes(['Retirada no meu endereço','Entrega em ponto combinado'])}</select></label>
    <label>Pagamento<select name="tipo"><option>Doação</option><option>Remunerada</option></select></label>
    <label>Valor, se remunerada (vazio = A combinar)<input name="preco" placeholder="Ex.: R$ 10"></label>
    <label>Cidade<input name="cidade" value="Valença" required list="cidades"></label><datalist id="cidades">${opcoes(BAIXO_SUL)}</datalist>
    <label>UF<input name="uf" value="BA" required maxlength="2"></label>
    <label>Bairro<input name="bairro" required></label>
    <label>Local: rua, número e referência (só quem aceitar vê)<input name="referencia" required></label>
    <button type="button" id="gps">Usar minha localização</button><button type="button" id="buscar">Buscar pelo bairro</button>
    <div id="mapa"></div><div id="revisao"></div><button class="cta">Revisar anúncio</button></form>`;
  criarMapa();
  mapa.on('click', e => marcar(e.latlng.lat, e.latlng.lng));
  const f = $('#f');
  $('#gps').onclick = () => localizar((a, o) => mapa && marcar(a, o));
  $('#buscar').onclick = async () => {
    const q = encodeURIComponent(`${f.bairro.value}, ${f.cidade.value}, ${f.uf.value}, Brasil`);
    try {
      const [r] = await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${q}`)).json();
      r ? marcar(+r.lat, +r.lon) : avisar('Bairro não encontrado. Toque no mapa para marcar.');
    } catch { avisar('Busca indisponível. Toque no mapa para marcar.'); }
  };
  f.onsubmit = async e => {
    e.preventDefault();
    if (!ponto) return avisar('Marque o ponto no mapa antes de publicar.');
    const d = Object.fromEntries(new FormData(f));
    const valor = d.tipo === 'Remunerada' ? d.preco.trim() || 'A combinar' : '';
    $('#revisao').innerHTML = `<article><b>Confira antes de publicar</b><br>${esc(d.categoria)}, ${esc(d.volume)}<br>${esc(d.dia.split('-').reverse().join('/'))}, ${esc(d.horario)}<br>${esc(d.distribuicao)}<br>${esc(valor || 'Doação')}<br>${esc(d.bairro)}, ${esc(d.referencia)}<br><b>Descarte seguro:</b> ${GUIA[d.categoria]}<br><button type="button" id="confirmar">Confirmar publicação</button></article>`;
    f.oninput = () => $('#revisao').innerHTML = '';
    $('#confirmar').onclick = async ev => {
    const botao = ev.target; botao.disabled = true;
    try {
      const { arq, dia, horario, tipo, preco, ...p } = d;
      p.disponibilidade = `${dia.split('-').reverse().join('/')}, ${horario}`; p.valor = valor || null;
      p.uf = p.uf.toUpperCase(); p.cidade = p.cidade.trim(); p.lat = ponto[0]; p.lng = ponto[1];
      if (arq.size) p.foto = await reduzir(arq);
      ok(await db.rpc('publicar', { p }));
      avisar('Material publicado!'); ir('inicio'); carregar();
    } catch { botao.disabled = false; }
    };
  };
}

const LOGINS = {
  teste: 'Teste rápido em 2 celulares', fornecedor: 'Entrar como fornecedor ou comércio',
  catador: 'Entrar como catador ou cooperativa', cadastro: 'Criar conta', email: 'Entrar com código por e-mail'
};

function entrar(tipo = 'teste'){
  if (!db) { $('#tela').innerHTML = '<h1>Falta conectar o banco</h1><p>Preencha <b>src/config.js</b> com a URL e a chave anon do Supabase. O passo a passo está no README.</p>'; return; }
  const novo = tipo === 'cadastro', teste = tipo === 'teste', codigo = tipo === 'email', senha = !teste && !codigo;
  const campo = (id, rotulo, t = 'text') => `<label>${rotulo}<input id="${id}" type="${t}"></label>`;
  const marca = (id, texto) => `<label><input type="checkbox" id="${id}" style="width:auto;min-height:0"> ${texto}</label><br>`;
  $('#tela').innerHTML = `<h1>${LOGINS[tipo]}</h1>
    ${teste || novo ? campo('nome','Seu nome') + '<label>Perfil<select id="papel"><option value="fornecedor">Fornecedor</option><option value="catador">Catador</option></select></label>' : ''}
    ${teste ? '' : campo('email','E-mail','email')}
    ${senha ? campo('senha','Senha (mínimo 8 caracteres)','password') : ''}
    ${codigo ? '<button id="enviar">Enviar código</button>' + campo('codigo','Código recebido') : ''}
    ${novo ? marca('termos','Li e aceito os termos') + '<details><summary>Termos de uso (rascunho)</summary><p>Seus dados de contato, fotos e localização servem apenas para organizar coletas. O ponto aproximado fica visível a usuários logados; o endereço, só ao catador que aceitar. Combine pagamentos diretamente; o app não os processa.</p></details>' : ''}
    ${teste ? '' : marca('manter','Manter-me conectado neste aparelho (salva a sessão no navegador)')}
    <button class="cta" id="ok">${novo ? 'Criar conta' : 'Entrar'}</button><h2>Outras opções</h2>
    ${Object.entries(LOGINS).filter(([k]) => k !== tipo).map(([k, v]) => `<button data-t="${k}">${v}</button>`).join('')}`;
  $('#tela').querySelectorAll('[data-t]').forEach(b => b.onclick = () => entrar(b.dataset.t));
  if (codigo) $('#enviar').onclick = async () => { ok(await db.auth.signInWithOtp({ email:$('#email').value, options:{ shouldCreateUser:false } })); avisar('Código enviado. Veja seu e-mail.'); };
  $('#ok').onclick = async () => {
    const nome = $('#nome')?.value.trim(), papel = $('#papel')?.value, email = $('#email')?.value.trim(), password = $('#senha')?.value;
    if ((teste || novo) && !nome) return avisar('Diga seu nome.');
    if (senha && (!email || password.length < 8)) return avisar('Informe o e-mail e uma senha com 8 caracteres ou mais.');
    if (novo && !$('#termos').checked) return avisar('Aceite os termos para criar a conta.');
    localStorage.setItem('manter', teste || $('#manter').checked ? 'sim' : 'nao');
    if (novo) {
      const d = ok(await db.auth.signUp({ email, password, options:{ data:{ nome, papel }, emailRedirectTo: location.origin + location.pathname } }));
      if (d.user && !d.user.identities?.length) return avisar('Este e-mail já tem cadastro. Faça login.');
      if (!d.session) return avisar('Enviamos um e-mail de verificação. Confirme e depois entre.');
    } else if (teste) {
      const atual = (await db.auth.getSession()).data.session?.user;
      if (atual && !atual.is_anonymous) await db.auth.signOut();
      if (!atual || !atual.is_anonymous) ok(await db.auth.signInAnonymously());
      const { data } = await db.auth.getUser();
      ok(await db.from('profiles').upsert({ id:data.user.id, nome, papel }));
    } else if (codigo) ok(await db.auth.verifyOtp({ email, token:$('#codigo').value.trim(), type:'email' }));
    else ok(await db.auth.signInWithPassword({ email, password }));
    iniciar();
  };
}

function catalogo(){
  $('#tela').innerHTML = '<h1>Catálogo de materiais</h1>' + Object.entries(GUIA).map(([k, v]) => `<article><b>${k}</b><br>${v}</article>`).join('');
}

function pesquisa(){
  $('#tela').innerHTML = `<h1>Por que separar?</h1>
  <p>Material seco e separado não se mistura com restos de comida, vale mais para quem recicla e deixa de ir para o lixão ou aterro.</p>
  <p>Sua cidade ainda não tem coleta seletiva completa? Comece separando secos de molhados e combine a entrega com um catador ou cooperativa.</p>
  <h2>Fontes para conferir</h2>
  <article><a href="https://www.planalto.gov.br/ccivil_03/_ato2007-2010/2010/lei/l12305.htm">Lei 12.305/2010, Política Nacional de Resíduos Sólidos</a></article>
  <article><a href="https://jornalgrandebahia.com.br/?p=995108">Valença, Maraú e Ilhéus iniciam encerramento de lixões</a> (notícia antiga; confirme a situação atual)</article>
  <article><a href="https://atarde.com.br/bahia/bahia-articula-plano-para-coleta-seletiva-e-mira-na-geracao-de-renda-1386933">Bahia articula plano para coleta seletiva</a> (A Tarde)</article>
  <h2>Números de Valença e Baixo Sul</h2><p>Ainda não temos dados locais verificados. Se você atua na prefeitura ou em cooperativa, peça o volume coletado e o destino atual dos resíduos.</p>`;
}

function abrirMenu(){
  const itens = [['conta', S.perfil ? 'Minha conta' : 'Entrar na conta'], ['inicio','Ver mapa'], ['catalogo','Acessar catálogo'], ['pesquisa','Pesquisa e importância da coleta'], ['trocar','Trocar de conta'], ['opiniao','Avaliar o app'], ['sair','Sair']];
  $('#menu nav').innerHTML = `<p><b>${esc(S.perfil?.nome || 'Visitante')}</b><br>${esc(S.user?.email || (S.user ? 'Conta de teste' : ''))}<br>${esc(S.perfil?.papel)}</p>` +
    itens.map(([k, t]) => `<button data-k="${k}">${t}</button>`).join('') + '<button data-k="fechar">Fechar</button>';
  $('#menu').showModal();
}

$('#abrirMenu').onclick = abrirMenu;
$('#menu').onclick = async e => {
  if (e.target === $('#menu')) return $('#menu').close();
  const k = e.target.dataset.k; if (!k) return;
  $('#menu').close();
  if (k === 'fechar') return;
  if (k === 'opiniao') return opiniao();
  if (k === 'sair' || k === 'trocar') { await limpar(); await db?.auth.signOut(); return ir('entrar'); }
  ir(k === 'conta' ? 'entrar' : k);
};
$('#escopo').value = S.escopo;
$('#escopo').onchange = e => { S.escopo = e.target.value; localStorage.setItem('escopo', S.escopo); if (S.tela === 'inicio') listar(); };
document.addEventListener('visibilitychange', () => { if (!document.hidden) carregar(); });
navigator.serviceWorker?.register('sw.js');
db ? iniciar() : ir('entrar');
