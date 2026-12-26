# PPA – MVP de coleta seletiva (Etapa 1)

## Árvore
    ppa/
    ├── index.html  sw.js  manifest.webmanifest  icon.svg
    ├── README.md  .gitignore  .env.example
    ├── src/       app.js  config.js  data.js  styles.css
    └── supabase/  schema.sql

## 1. Supabase
1. Crie um projeto em supabase.com.
2. SQL Editor: execute uma vez `supabase/schema.sql` e depois `supabase/schema_etapa2.sql`.
3. Authentication: ative **Anonymous sign-ins** (teste rápido).
4. Para login por código: no modelo de e-mail "Magic Link", inclua `{{ .Token }}`.
5. Copie a URL e a chave anon para `src/config.js`.

## 2. Rodar no computador
    python3 -m http.server 8000
Abra http://localhost:8000 (no Windows: `py -m http.server 8000`).

## 3. GitHub (crie antes um repositório vazio)
    git init
    git add .
    git commit -m "PPA: MVP etapa 1"
    git branch -M main
    git remote add origin https://github.com/SEU-USUARIO/ppa.git
    git push -u origin main

## 4. Publicar com HTTPS
Celulares exigem HTTPS para localização e alertas. Importe o repositório na Vercel
(preset "Other", sem build) ou use GitHub Pages.

## 5. Teste com 2 celulares
1. A: Teste rápido > Fornecedor. B: Teste rápido > Catador.
2. B: Ativar alertas. A: Publicar material.
3. B recebe o aviso, aceita; A vê a mudança. B: a caminho > concluir.
Para testar a trava, use um terceiro aparelho como catador.

## Notificações
Funcionam com o app aberto. No iPhone (iOS 16.4+), é preciso abrir no Safari,
"Adicionar à Tela de Início" e abrir pelo ícone. O navegador pode suspender o app em segundo plano.

## Limites da Etapa 1 (fazer antes do uso público)
- Web Push com app fechado (chaves VAPID + Edge Function).
- Qualquer usuário logado lê a lista de coletas (ponto aproximado, observações e foto).
- Contas de teste anônimas: desative no lançamento. Sair de uma delas não permite recuperá-la.
- Fotos ficam no banco; migrar para Supabase Storage.
- Moderação, limite de publicações, política de privacidade (LGPD) e exclusão de dados.

## Etapa 2 (fluxogramas)
- Authentication: deixe "Confirm email" ligado e coloque o endereço do app em URL Configuration > Site URL.
- Coleta sem confirmação volta ao mapa após 2 horas (rotina a cada 5 minutos).
- Teste: aceite, converse, confirme nos dois celulares e avalie.
- Opiniões sobre o app: tabela `feedback` no painel do Supabase.
