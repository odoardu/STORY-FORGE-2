# Perfis, revisão e Google Drive

Com Node 22.13 ou mais recente, abra `node --env-file-if-exists=.env.local server.mjs`. Na entrada, escolha **Criar primeiro perfil**. Em acesso local, o primeiro perfil é o administrador. Para incluir outra pessoa, o administrador gera um convite de uso único. Entregue o código à pessoa autorizada. Ela usa **Criar perfil** na mesma instância do servidor. Cada perfil tem sua própria senha e pode escolher um avatar com iniciais ou enviar uma foto. O sistema gera um identificador de menção estável a partir do nome.

Após escolher um perfil, o Story Forge abre **Projetos**. O cartão **Novo post** abre um rascunho e salva a área de trabalho anterior. Clique em uma capa para ver as pranchetas e os comentários. O menu de cada cartão oferece **Abrir**, **Renomear** e **Excluir** conforme as permissões. Use **Editar projeto** para voltar à prancheta selecionada no editor. O **×** do editor salva a arte local e volta para **Projetos**. **Salvar rascunho**, na exportação, salva o trabalho atual com o nome escolhido. Os comentários ficam disponíveis desde a criação do rascunho. As artes são sincronizadas ao salvar o projeto ou voltar ao hub. Digite `@` nos comentários para procurar alguém pelo nome. Depois de publicar no canal escolhido, o criador ou o administrador pode usar **Registrar publicação**.

Na revisão, **Baixar projeto** reúne as artes alteradas em um ZIP. Selecione uma arte para baixar só aquela imagem. Stories e Reels aparecem isolados quando são o formato ativo. A galeria usa imagens estáticas. Para exportar vídeo em MP4, use o editor. Nas pranchetas antigas que ainda têm só uma miniatura, reabra a arte no editor e salve o rascunho para disponibilizar o PNG à equipe.

## Google Drive

1. No [Google Cloud Console](https://console.cloud.google.com/), crie ou selecione um projeto e ative a Google Drive API e a Google Picker API. Em **Google Auth Platform**, configure a tela de autorização e adicione o escopo `https://www.googleapis.com/auth/drive.file`. Em **Público-alvo**, use **Interno** se a conta e o projeto forem de uma organização Workspace compatível. Para Gmail pessoal, use **Externo** e mude para **Em produção** quando for ativar o acesso contínuo. O Google expira em sete dias a autorização de apps externos em modo de teste com acesso ao Drive.
2. Em **Clientes**, crie um cliente OAuth do tipo **Aplicativo para computador** e baixe o JSON. Mantenha o arquivo local, fora do site e do repositório.
3. Na raiz do projeto, execute `node --env-file-if-exists=.env.local scripts/connect-drive.mjs "C:/caminho/cliente.json"`. Abra o endereço que o comando exibir e selecione a pasta **STORY FORGE DB**. O comando guarda a autorização e a chave de criptografia no diretório local do Story Forge, fora do repositório. Reinicie o servidor. Use `node --env-file-if-exists=.env.local scripts/connect-drive.mjs --check` para validar a permissão de gravação.
4. Para instalações já configuradas, as variáveis `STORYFORGE_DRIVE_*` continuam disponíveis como alternativa ao arquivo local. Guarde um backup seguro da chave de criptografia existente e do SQLite. Reconectar a mesma pasta preserva a chave.

O servidor salva as artes no SQLite antes de enviá-las ao Drive. Quando o Drive está configurado, usa AES-256-GCM para as cópias locais e remotas. As artes salvas antes da conexão entram na fila de sincronização. Se o Google ficar indisponível, os downloads continuam pela cópia local e o servidor tenta sincronizar novamente em segundo plano. Arquivos de uma configuração antiga, armazenados apenas no Drive, ganham uma cópia local após o primeiro download. A equipe baixa os arquivos na tela do projeto com seu perfil autenticado. As artes editáveis continuam no navegador.

## Servidor

- `STORYFORGE_TEAM_DB` aponta para um arquivo SQLite em armazenamento persistente, fora da pasta do projeto. O padrão fica na pasta `StoryForge` dentro dos dados locais do usuário. Faça backup com o serviço parado ou com a ferramenta de backup do SQLite.
- `STORYFORGE_ORIGIN` define a origem HTTPS exata quando houver proxy. O servidor Node escuta apenas no loopback. Em instalação compartilhada, use um proxy HTTPS na mesma máquina e restrinja o acesso da equipe. O seletor de perfis apresenta nomes e avatares antes da autenticação para permitir a escolha da conta.
- `STORYFORGE_SETUP_KEY` é a chave inicial de configuração. Defina um valor longo e aleatório **antes** de expor o serviço. Os perfis seguintes exigem convite.
- O site estático na Vercel continua abrindo a biblioteca local. A API da equipe precisa de um servidor Node com disco persistente e acesso pela mesma origem. O SQLite local não deve ser colocado no sistema de arquivos efêmero de uma função.

## Redefinição de senha

Somente o operador autorizado do servidor deve executar o procedimento. Use o mesmo arquivo de configuração do servidor. No PowerShell 7, execute:

```powershell
Read-Host "Nova senha (mínimo de 8 caracteres)" -MaskInput | node --env-file-if-exists=.env.local scripts/reset-team-password.mjs @nome
```

O comando invalida as sessões do perfil. Informe à pessoa a nova senha por um canal privado.
