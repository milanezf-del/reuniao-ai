# Meeting AI — Assistente Inteligente de Reuniões

Aplicação web responsiva em **português do Brasil (pt-BR)** para organização de reuniões, pautas, participantes, controle de sessão, transcrição ao vivo, atas estruturadas, plano de ação, agenda local e chat com IA no servidor.

## Arquitetura e Tecnologias

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons
- **Persistência local**: IndexedDB (`meeting_ai_db`) com 8 object stores relacionados por IDs
- **Servidor seguro**: Express + Vite middleware + WebSocket (`ws`) na porta `3000` (`server.ts`)
- **IA no servidor**: SDK oficial `@google/genai`
  - **Texto e Atas (JSON Schema)**: `gemini-4-hydrogen` via `/api/ai/chat` e `/api/ai/minutes`
  - **Transcrição ao Vivo (Live API `v1beta`)**: `gemini-3.5-transcribe-live` via bridge WebSocket `/ws/transcribe` e teste real em `/api/transcription/test`

## Padrão Strategy de Transcrição (`ITranscriptionProvider`)

A captura e streaming de transcrição utiliza o padrão **Strategy** em `src/services/transcription/`:

- Interface `ITranscriptionProvider` com os métodos `start`, `sendAudio`, `pause`, `resume`, `stop`, `onResult` e `onError`.
- Segmentos normalizados (`NormalizedTranscriptSegment`) com `id`, `meetingId`, `text`, `status` (`parcial` | `final`), `provider`, e campos opcionais `startMs`, `endMs` e `speakerId` (sem invenção de tempos ou nomes).
- **GeminiLiveTranscriptionStrategy**: implementado e integrado ao protocolo Gemini Live API (`v1beta`, `Modality.TEXT`, `inputAudioTranscription`, entrada PCM 16kHz).
- **Alternativas mantidas explicitamente indisponíveis** até validação em sessão real:
  - `AssemblyAI STT 3.7 Realtime` (`ASSEMBLYAI_API_KEY`)
  - `Groq whisper-large-v3` e `whisper-large-v3-turbo` (`GROQ_API_KEY`)
  - `NVIDIA Nemotron 3.5 ASR Streaming 0.6B` (`NEMOTRON_ASR_URL` + `NEMOTRON_ASR_TOKEN`)
  - `Faster-Whisper / RealtimeSTT` (`FASTER_WHISPER_URL` + `FASTER_WHISPER_TOKEN`)

## Configurações > IA e Transcrição

- Seleciona inicialmente **Gemini (Gratuito)** (`gemini-3.5-transcribe-live`) quando disponível.
- Exibe modelo, modo, idioma `pt-BR`, suporte à detecção automática, condição de gratuidade e status real (`não configurado`, `pronto`, `conectando`, `indisponível` ou `cota esgotada`).
- Botões **Testar conexão** (abre sessão real no servidor), **Salvar preferências** e **Restaurar padrão**.
- Nunca ativa cobrança nem troca fornecedor automaticamente.

## Segurança e Privacidade

- **Sem áudio bruto salvo no navegador**: o streaming PCM 16kHz trafega apenas em memória pela sessão WebSocket; arquivos selecionados registram apenas metadados (`nome`, `tipo`, `tamanho`).
- **Sem segredos no navegador**: chaves e tokens (`GEMINI_API_KEY`, `ASSEMBLYAI_API_KEY`, `GROQ_API_KEY`, URLs/tokens de servidores próprios) residem exclusivamente em variáveis de ambiente do servidor. Apenas preferências não sensíveis são persistidas no IndexedDB.

## Execução Local

```bash
npm install
npm run dev
```

Para build de produção:

```bash
npm run build
npm start
```
