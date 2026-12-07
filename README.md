# Face Morpher

Deforme rostos em tempo real pela câmera: faça uma **pinça** (polegar + indicador) perto de
qualquer parte do rosto e arraste para puxar ou empurrar. As deformações acumulam, seguem a
cabeça quando ela se move/gira/aproxima e são independentes por pessoa.

Vite + TypeScript, MediaPipe Tasks Vision (FaceLandmarker + HandLandmarker), WebGL2 puro.

## Rodar

Requer Node 20+.

```bash
npm install        # instala, copia o wasm do MediaPipe e baixa os modelos para public/models
npm run dev        # https://localhost:5173
```

O certificado é autoassinado (`@vitejs/plugin-basic-ssl`): o navegador vai avisar,
clique em "Avançado → Continuar".

Outros comandos:

| comando | o que faz |
|---|---|
| `npm run build` | checagem de tipos + build de produção em `dist/` |
| `npm run preview` | serve o `dist/` em HTTPS (também pela rede) |
| `npm test` | testes unitários e de DOM (Vitest + happy-dom) |
| `npm run e2e` | teste ponta a ponta no Chromium headless com câmera falsa (precisa do Playwright) |
| `npm run fetch-models -- --force` | baixa os modelos de novo |

Nada é carregado de CDN em runtime: os modelos ficam em `public/models/` e o wasm em `public/wasm/`.

## Abrir no celular

A câmera do navegador só funciona em **HTTPS**, por isso o servidor já sobe com HTTPS e
escutando na rede local.

1. Celular e computador na **mesma rede Wi-Fi**.
2. `npm run dev` e anote o endereço `Network`, ex.: `https://192.168.0.12:5173/`.
3. Abra esse endereço no **Chrome (Android)** ou **Safari (iOS)** do celular.
4. Aceite o aviso de certificado ("Avançado → Continuar" no Chrome; "Mostrar detalhes →
   visitar este site" no Safari).
5. Toque em **Iniciar câmera** e permita o acesso.

Se não abrir: confira se o firewall do computador libera a porta 5173 e se a rede não isola
os aparelhos (redes de visitante costumam isolar).

## Controles

| ação | desktop | celular |
|---|---|---|
| Deformar | pinça perto do rosto e arraste | modo **Toque** (já vem ligado): arraste o dedo sobre o rosto. A pinça também funciona |
| Desfazer último arrasto | `Z` ou **Desfazer** | **Desfazer** |
| Resetar tudo | `R` ou **Resetar** | **Resetar** |
| Ver onde dá para puxar | `P` ou **Pontos** | **Pontos** |
| Painel de debug | `D` ou **Debug** | **Debug** |
| Trocar câmera | **Câmera** (só aparece se houver mais de uma) | **Câmera** (frontal ↔ traseira) |

Indicador da pinça: círculo branco = mão aberta; laranja = pinça fechada sem rosto agarrado;
verde = arrastando. Se a pinça fechar um pouco antes de chegar ao rosto, ela continua tentando
agarrar por 0,6 s. Se a mão tapar o rosto e o detector perdê-lo por um instante, o rosto ainda
pode ser agarrado na última posição boa (até 1 s).

No painel **Debug**, a linha "mãos" mostra cada mão (esquerda/direita), se a pinça está
fechada, a razão entre os dedos (fecha abaixo de 0,25) e o resultado do último gesto:
"agarrou", "sem rosto" ou "longe do rosto".

No modo toque, o mouse também deforma (útil para testar no notebook).

Modo **Pontos**: mostra pontos-guia nas partes boas de puxar (testa, sobrancelhas, nariz,
bochechas, boca, queixo, laterais e orelhas). Um círculo verde marca o ponto exato que a sua
pinça aberta (ou o mouse, no modo toque) agarraria naquele lugar. Qualquer ponto do rosto
pode ser puxado; os pontos-guia só orientam.

## Painel de debug

Mostra FPS de render e de detecção, tempo de detecção, delegate (GPU/CPU) e se a detecção está
no worker, quantidade de rostos, estado da pinça por mão. Tem sliders para os limiares da
pinça, frames de confirmação, raio do pincel, raio de captura, deslocamento máximo, anéis da
malha, parâmetros do One Euro Filter, máximo de rostos, frequência da mão e confiança mínima,
além do toggle para desenhar a malha e os landmarks.

## Como funciona (resumo)

- **Detecção num Web Worker**: o MediaPipe é síncrono, então ele roda fora da thread principal.
  O vídeo é desenhado a cada frame (`requestVideoFrameCallback`) com os últimos landmarks,
  mesmo que a detecção atrase. GPU por padrão, CPU como fallback automático, e a thread
  principal como último recurso se o worker não subir.
- **Malha**: 478 landmarks + 3 anéis (1.2x, 1.4x e 1.9x a partir do centro do contorno,
  72 pontos cada). O anel externo nunca se move, para a deformação se dissolver no fundo.
  A triangulação (Delaunay) é feita uma vez e reaproveitada.
- **Deformação no referencial do rosto**: deslocamentos guardados por vértice em unidades de
  "distância entre os olhos" (medida em 3D, não encolhe quando a cabeça gira de lado) e
  sem a rotação do rosto. Por isso acompanham a cabeça.
- **Pincel gaussiano** com limite por vértice e **proteção contra dobra**: se um passo do
  arrasto inverter ou esmagar algum triângulo, o passo é reduzido.
- **Pinça** com histerese (fecha < 0.25, abre > 0.35) e confirmação de 2 frames.
- **Várias pessoas**: IDs estáveis por associação gulosa com previsão de velocidade. Um rosto
  que some guarda a deformação por 3 s. Durante um arrasto, poses que saltam (mão tapando o
  rosto) são ignoradas e o rosto não expira.
- **Perfil leve** em celular: até 2 rostos, mão em frames alternados, resolução do canvas
  limitada. Em qualquer aparelho, se a detecção passar de 30 ms a mão passa a rodar em
  frames alternados.

## Estrutura

```
src/
  config.ts          parâmetros + perfil desktop/leve
  math.ts            vetores e landmarks em pixels
  coords.ts          vídeo <-> tela <-> clip (object-fit: cover + espelho)
  camera.ts          getUserMedia, troca de câmera, erros legíveis
  detection.ts       FaceLandmarker/HandLandmarker (GPU -> CPU)
  detection.worker.ts  worker de detecção
  detectorClient.ts  fachada worker / thread principal
  filters.ts         One Euro Filter
  tracking.ts        IDs estáveis (genérico: rostos e mãos)
  faceFrame.ts       referencial local do rosto
  mesh.ts            malha + anéis + Delaunay
  deformation.ts     pincel, limite, proteção contra dobra, undo
  gesture.ts         pinça com histerese
  scene.ts           rostos + mãos + arrastos (sem DOM)
  renderer.ts        WebGL2
  ui.ts              tela inicial, botões, painel de debug, atalhos
  main.ts            loop principal
tests/               Vitest (happy-dom)
e2e/run.mjs          Playwright com câmera falsa
```

## Limitações conhecidas

- O detector de rosto é de curto alcance: rostos muito pequenos no quadro (pessoa a mais de
  ~2 m) não são detectados.
- A deformação é 2D: com a cabeça muito de perfil ela acompanha, mas não "dá a volta" no rosto.
- Com detecção lenta, a malha deformada fica alguns ms atrás do vídeo em movimentos rápidos.

## Publicar no GitHub Pages

O workflow `.github/workflows/pages.yml` testa, builda e publica a cada push na `main`.
Em **Settings → Pages**, escolha **Source: GitHub Actions**. O site fica em
`https://<usuario>.github.io/<repo>/`, já em HTTPS, então dá para abrir direto no celular.
(Pages em repositório privado exige plano pago do GitHub.)
