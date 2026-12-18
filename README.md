# Giro para desktop

App do Giro para Windows e Linux. Abre o Giro (https://giro.almabrandingoficial.com.br)
numa janela própria, fica no ícone perto do relógio, avisa mensagem nova do WhatsApp,
abre junto com o computador e se atualiza sozinho.

O sistema continua no servidor: tudo que muda no Giro aparece aqui na hora,
sem precisar gerar versão nova do app. Versão nova só é preciso quando mudar
este código (ícone, bandeja, avisos).

## Soltar uma versão nova

1. Mude `"version"` no package.json (ex.: 1.0.1).
2. `git commit -am "versao 1.0.1" && git tag v1.0.1 && git push && git push --tags`
3. Em uns 10 minutos os instaladores aparecem em Releases. Os computadores
   com o Giro instalado baixam e instalam sozinhos.

## Testar no computador

    npm install
    npm start
