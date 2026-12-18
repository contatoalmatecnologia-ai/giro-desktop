// Giro para desktop: abre o Giro numa janela própria, fica na bandeja,
// avisa mensagem nova do WhatsApp, abre com o computador e se atualiza sozinho.
// O sistema continua no servidor; aqui é só a "casca" do Windows/Linux.

const { app, BrowserWindow, Tray, Menu, Notification, shell, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const URL_GIRO = process.env.GIRO_URL || 'https://giro.almabrandingoficial.com.br';
const ORIGEM = new URL(URL_GIRO).origin;
const OCULTO = process.argv.includes('--oculto');

app.setAppUserModelId('br.com.fellocacoes.giro');
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const ativo = (nome) => path.join(__dirname, 'assets', nome);
const ICONE = nativeImage.createFromPath(ativo('icone.png'));
const BANDEJA = nativeImage.createFromPath(ativo('bandeja.png')).resize({ width: 16, height: 16 });
const BANDEJA_AVISO = nativeImage.createFromPath(ativo('bandeja-aviso.png')).resize({ width: 16, height: 16 });

let janela = null;
let bandeja = null;
let saindo = false;
let atualizacaoPronta = false;

// ------------------------------------------------------------ preferências
const arqPref = () => path.join(app.getPath('userData'), 'preferencias.json');
function lerPref() {
  try {
    return JSON.parse(fs.readFileSync(arqPref(), 'utf8'));
  } catch {
    return {};
  }
}
function gravarPref(mudar) {
  const p = { ...lerPref(), ...mudar };
  try {
    fs.writeFileSync(arqPref(), JSON.stringify(p));
  } catch {
    /* sem disco: só perde a preferência */
  }
  return p;
}

// ------------------------------------------------------------ abrir com o computador
const arqAutostartLinux = () => path.join(os.homedir(), '.config', 'autostart', 'giro.desktop');
function abreComOSistema() {
  if (process.platform === 'linux') return fs.existsSync(arqAutostartLinux());
  return app.getLoginItemSettings().openAtLogin;
}
function definirAbreComOSistema(ligar) {
  if (process.platform === 'linux') {
    const exe = process.env.APPIMAGE || process.execPath;
    try {
      if (ligar) {
        fs.mkdirSync(path.dirname(arqAutostartLinux()), { recursive: true });
        fs.writeFileSync(
          arqAutostartLinux(),
          `[Desktop Entry]\nType=Application\nName=Giro\nExec="${exe}" --oculto\nX-GNOME-Autostart-enabled=true\n`,
        );
      } else fs.rmSync(arqAutostartLinux(), { force: true });
    } catch {
      /* pasta sem permissão: segue sem */
    }
  } else {
    app.setLoginItemSettings({ openAtLogin: ligar, args: ['--oculto'] });
  }
  gravarPref({ abreComOSistema: ligar });
  montarMenuBandeja();
}

// ------------------------------------------------------------ janela
function mostrar() {
  if (!janela) return;
  if (janela.isMinimized()) janela.restore();
  janela.show();
  janela.focus();
}

/** Vai para uma tela do Giro sem recarregar tudo (o Giro usa rotas do navegador). */
function irPara(caminho) {
  mostrar();
  janela.webContents
    .executeJavaScript(
      `history.pushState({}, '', ${JSON.stringify(caminho)}); dispatchEvent(new PopStateEvent('popstate')); true`,
    )
    .catch(() => janela.loadURL(URL_GIRO + caminho));
}

function criarJanela() {
  const pref = lerPref();
  const pos = pref.janela || {};
  janela = new BrowserWindow({
    width: pos.width || 1360,
    height: pos.height || 860,
    x: pos.x,
    y: pos.y,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Giro',
    icon: ICONE,
    autoHideMenuBar: true,
    backgroundColor: '#16191d',
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      // continua contando mensagens com a janela escondida na bandeja
      backgroundThrottling: false,
      spellcheck: true,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  janela.webContents.session.setSpellCheckerLanguages(['pt-BR']);
  if (pos.maximizada) janela.maximize();

  janela.loadURL(URL_GIRO);
  janela.once('ready-to-show', () => {
    if (!OCULTO) janela.show();
  });

  // fechar no X esconde na bandeja; sair de verdade é pelo menu da bandeja
  janela.on('close', (e) => {
    if (saindo) return;
    e.preventDefault();
    janela.hide();
    if (!lerPref().avisouBandeja && Notification.isSupported()) {
      new Notification({ title: 'O Giro continua aberto', body: 'Ele fica perto do relógio e avisa quando chegar mensagem. Para fechar de vez, use Sair no ícone.', icon: ICONE }).show();
      gravarPref({ avisouBandeja: true });
    }
  });

  let espera = null;
  const guardarPosicao = () => {
    clearTimeout(espera);
    espera = setTimeout(() => {
      if (!janela || janela.isDestroyed()) return;
      gravarPref({ janela: { ...janela.getNormalBounds(), maximizada: janela.isMaximized() } });
    }, 500);
  };
  janela.on('resize', guardarPosicao);
  janela.on('move', guardarPosicao);
  janela.on('focus', () => janela.flashFrame(false));

  // sem internet: tela simples que tenta de novo sozinha
  janela.webContents.on('did-fail-load', (_e, codigo, _desc, _url, principal) => {
    if (principal && codigo !== -3) void janela.loadFile(path.join(__dirname, 'offline.html'), { query: { url: URL_GIRO } });
  });

  janela.webContents.on('page-title-updated', (_e, titulo) => contarNaoLidas(titulo));
  janela.webContents.on('did-start-navigation', (d) => {
    if (d.isMainFrame && !d.isSameDocument) recomecarContagem();
  });

  janela.webContents.on('context-menu', (_e, p) => {
    const itens = [];
    if (p.misspelledWord) {
      for (const s of p.dictionarySuggestions.slice(0, 4)) itens.push({ label: s, click: () => janela.webContents.replaceMisspelling(s) });
      if (itens.length) itens.push({ type: 'separator' });
    }
    if (p.isEditable) itens.push({ role: 'cut', label: 'Recortar' });
    if (p.selectionText || p.isEditable) itens.push({ role: 'copy', label: 'Copiar' });
    if (p.isEditable) itens.push({ role: 'paste', label: 'Colar' }, { role: 'selectAll', label: 'Selecionar tudo' });
    if (p.linkURL) itens.push({ label: 'Copiar endereço do link', click: () => require('electron').clipboard.writeText(p.linkURL) });
    if (itens.length) Menu.buildFromTemplate(itens).popup();
  });
}

// ------------------------------------------------------------ mensagens novas
// O Giro já mostra no título "(3) Giro" com as mensagens não lidas do WhatsApp.
let naoLidas = null;
let baseTimer = null;
function recomecarContagem() {
  naoLidas = null;
  clearTimeout(baseTimer);
  // se em 30 s não apareceu número, é porque não tem nada não lido
  baseTimer = setTimeout(() => {
    if (naoLidas === null) naoLidas = 0;
  }, 30000);
}
function contarNaoLidas(titulo) {
  const m = /^\((\d+)\)/.exec(titulo || '');
  const n = m ? Number(m[1]) : 0;
  if (naoLidas === null) {
    // primeira leitura depois de abrir: só guarda, não avisa
    if (m) naoLidas = n;
  } else {
    if (n > naoLidas && !(janela.isVisible() && janela.isFocused())) avisarMensagem(n - naoLidas, n);
    naoLidas = n;
  }
  if (bandeja) {
    bandeja.setImage(n > 0 ? BANDEJA_AVISO : BANDEJA);
    bandeja.setToolTip(n > 0 ? `Giro · ${n} mensage${n > 1 ? 'ns' : 'm'} não lida${n > 1 ? 's' : ''}` : 'Giro');
  }
  if (process.platform === 'linux') app.setBadgeCount(n);
}
function avisarMensagem(novas, total) {
  janela.flashFrame(true);
  if (!Notification.isSupported()) return;
  const nota = new Notification({
    title: novas > 1 ? `${novas} mensagens novas no WhatsApp` : 'Mensagem nova no WhatsApp',
    body: `${total} não lida${total > 1 ? 's' : ''} no Giro. Clique para abrir as conversas.`,
    icon: ICONE,
  });
  nota.on('click', () => irPara('/conversas'));
  nota.show();
}

// ------------------------------------------------------------ bandeja
function montarMenuBandeja() {
  if (!bandeja) return;
  bandeja.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir o Giro', click: mostrar },
      { label: 'Conversas', click: () => irPara('/conversas') },
      { type: 'separator' },
      { label: process.platform === 'linux' ? 'Abrir ao ligar o computador' : 'Abrir com o Windows', type: 'checkbox', checked: abreComOSistema(), click: (i) => definirAbreComOSistema(i.checked) },
      { label: 'Recarregar', click: () => janela && janela.loadURL(URL_GIRO) },
      { type: 'separator' },
      atualizacaoPronta
        ? { label: 'Reiniciar e atualizar', click: () => instalarAtualizacao() }
        : { label: `Versão ${app.getVersion()}`, enabled: false },
      { label: 'Sair', click: () => sair() },
    ]),
  );
}
function criarBandeja() {
  bandeja = new Tray(BANDEJA);
  bandeja.setToolTip('Giro');
  bandeja.on('click', mostrar);
  montarMenuBandeja();
}
function sair() {
  saindo = true;
  app.quit();
}

// ------------------------------------------------------------ atualização automática
let atualizador = null;
function instalarAtualizacao() {
  saindo = true;
  atualizador.quitAndInstall(true, true);
}
function iniciarAtualizacao() {
  if (!app.isPackaged) return;
  if (process.platform === 'linux' && !process.env.APPIMAGE) return;
  try {
    atualizador = require('electron-updater').autoUpdater;
  } catch {
    return;
  }
  atualizador.autoDownload = true;
  atualizador.autoInstallOnAppQuit = true;
  atualizador.on('error', () => {
    /* sem internet ou sem versão nova publicada: tenta na próxima */
  });
  atualizador.on('update-downloaded', (info) => {
    atualizacaoPronta = true;
    montarMenuBandeja();
    if (Notification.isSupported()) {
      const nota = new Notification({
        title: `Giro ${info.version} pronto para instalar`,
        body: 'Instala sozinho quando o Giro fechar. Clique para reiniciar agora.',
        icon: ICONE,
      });
      nota.on('click', instalarAtualizacao);
      nota.show();
    }
  });
  const procurar = () => atualizador.checkForUpdates().catch(() => {});
  procurar();
  setInterval(procurar, 4 * 60 * 60 * 1000);
}

// ------------------------------------------------------------ menu (atalhos)
function montarMenuApp() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Editar',
        submenu: [
          { role: 'undo', label: 'Desfazer' },
          { role: 'redo', label: 'Refazer' },
          { type: 'separator' },
          { role: 'cut', label: 'Recortar' },
          { role: 'copy', label: 'Copiar' },
          { role: 'paste', label: 'Colar' },
          { role: 'selectAll', label: 'Selecionar tudo' },
        ],
      },
      {
        label: 'Exibir',
        submenu: [
          { role: 'reload', label: 'Recarregar' },
          { type: 'separator' },
          { role: 'zoomIn', label: 'Aumentar' },
          { role: 'zoomOut', label: 'Diminuir' },
          { role: 'resetZoom', label: 'Tamanho normal' },
          { type: 'separator' },
          { role: 'togglefullscreen', label: 'Tela cheia' },
          { role: 'toggleDevTools', label: 'Ferramentas do desenvolvedor' },
        ],
      },
      { label: 'Janela', submenu: [{ role: 'minimize', label: 'Minimizar' }, { label: 'Esconder na bandeja', accelerator: 'CmdOrCtrl+W', click: () => janela && janela.hide() }] },
    ]),
  );
}

// ------------------------------------------------------------ links
// Documentos e boletos do Giro abrem numa janela do app (dá para imprimir).
// WhatsApp, Google Maps e outros sites abrem no navegador do computador.
app.on('web-contents-created', (_e, wc) => {
  wc.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(ORIGEM)) {
      return { action: 'allow', overrideBrowserWindowOptions: { icon: ICONE, autoHideMenuBar: true, width: 1000, height: 900 } };
    }
    if (/^(https?|mailto|tel):/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (!url.startsWith(ORIGEM) && !url.startsWith('file:')) {
      e.preventDefault();
      if (/^(https?|mailto|tel):/.test(url)) void shell.openExternal(url);
    }
  });
});

// ------------------------------------------------------------ início
app.on('second-instance', mostrar);
app.on('before-quit', () => {
  saindo = true;
});
app.on('window-all-closed', () => {
  /* fica na bandeja */
});

app.whenReady().then(() => {
  // na primeira vez, já deixa abrindo com o computador (dá para desligar na bandeja)
  if (lerPref().abreComOSistema === undefined) definirAbreComOSistema(true);
  montarMenuApp();
  criarJanela();
  criarBandeja();
  recomecarContagem();
  iniciarAtualizacao();
});
