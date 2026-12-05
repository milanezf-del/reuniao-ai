import { AudioSourceMode } from '../../models';

const WORKLET_PROCESSOR_CODE = `
class MeetingPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = [];
    this._targetChunkSamples = 2048;
  }

  _resampleTo16k(input, inputRate) {
    if (inputRate === 16000) return input;
    const ratio = inputRate / 16000;
    const newLength = Math.max(1, Math.floor(input.length / ratio));
    const output = new Float32Array(newLength);
    for (let i = 0; i < newLength; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = input[idx] || 0;
      const s1 = input[Math.min(idx + 1, input.length - 1)] || 0;
      output[i] = s0 + (s1 - s0) * frac;
    }
    return output;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }
    const channel = input[0];
    for (let i = 0; i < channel.length; i++) {
      this._buffer.push(channel[i]);
    }

    const neededInputSamples = Math.max(
      1024,
      Math.round(this._targetChunkSamples * (sampleRate / 16000))
    );

    if (this._buffer.length >= neededInputSamples) {
      const raw = new Float32Array(this._buffer.splice(0, neededInputSamples));
      const resampled = this._resampleTo16k(raw, sampleRate);

      let sumSq = 0;
      const int16 = new Int16Array(resampled.length);
      for (let i = 0; i < resampled.length; i++) {
        const s = Math.max(-1, Math.min(1, resampled[i]));
        sumSq += s * s;
        int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      const rms = Math.sqrt(sumSq / resampled.length);
      this.port.postMessage({ pcmBuffer: int16.buffer, rms }, [int16.buffer]);
    }

    return true;
  }
}
registerProcessor('meeting-pcm-processor', MeetingPcmProcessor);
`;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return window.btoa(binary);
}

function resampleAndEncodeInt16(
  input: Float32Array,
  inputRate: number
): { buffer: ArrayBuffer; rms: number } {
  let samples = input;
  if (inputRate !== 16000) {
    const ratio = inputRate / 16000;
    const newLen = Math.max(1, Math.floor(input.length / ratio));
    const resampled = new Float32Array(newLen);
    for (let i = 0; i < newLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = input[idx] ?? 0;
      const s1 = input[Math.min(idx + 1, input.length - 1)] ?? 0;
      resampled[i] = s0 + (s1 - s0) * frac;
    }
    samples = resampled;
  }

  let sumSq = 0;
  const int16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    sumSq += s * s;
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }

  return {
    buffer: int16.buffer,
    rms: Math.sqrt(sumSq / Math.max(1, samples.length)),
  };
}

function mapMediaError(err: unknown, context: 'mic' | 'tab'): Error {
  const name = err instanceof DOMException ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err);

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return new Error(
      context === 'mic'
        ? 'Permissão de microfone negada pelo usuário ou navegador.'
        : 'Compartilhamento de áudio da aba cancelado ou negado pelo usuário.'
    );
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return new Error(
      context === 'mic'
        ? 'Nenhum microfone foi encontrado neste dispositivo.'
        : 'Nenhuma fonte de áudio de aba disponível.'
    );
  }
  if (name === 'NotReadableError') {
    return new Error(
      'O dispositivo de áudio está em uso por outro aplicativo ou indisponível.'
    );
  }
  return new Error(msg || 'Falha ao iniciar captura de áudio.');
}

export interface AudioCaptureCallbacks {
  onAudioChunk: (pcm16kBase64: string) => void;
  onLevel: (levelPercent: number) => void;
  onTrackEnded?: (source: 'microfone' | 'aba_compartilhada') => void;
}

export interface AudioCaptureInfo {
  mode: AudioSourceMode;
  pipeline: 'AudioWorklet' | 'ScriptProcessor';
  sampleRate: number;
  hasMicTrack: boolean;
  hasTabTrack: boolean;
}

/**
 * Motor de captura via Web Audio API:
 * - getUserMedia para microfone (com cancelamento de eco)
 * - getDisplayMedia para aba compartilhada (descarta imediatamente vídeo; valida faixa de áudio)
 * - Combinação via GainNode + DynamicsCompressorNode sem retornar áudio para saída (evita eco/duplicação)
 * - Formatação 16kHz PCM Int16 via AudioWorklet com fallback para ScriptProcessorNode
 * - Não grava áudio bruto em disco ou armazenamento local
 */
export class AudioCaptureEngine {
  private micStream: MediaStream | null = null;
  private tabStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private workletUrl: string | null = null;
  private nodesToDisconnect: AudioNode[] = [];
  private paused = false;

  async start(
    mode: AudioSourceMode,
    callbacks: AudioCaptureCallbacks
  ): Promise<AudioCaptureInfo> {
    await this.stop();

    if (mode === AudioSourceMode.NENHUM) {
      throw new Error('Nenhuma fonte de áudio selecionada.');
    }

    if (!navigator.mediaDevices) {
      throw new Error(
        'API de mídia (mediaDevices) indisponível. Em produção, utilize HTTPS.'
      );
    }

    const wantMic =
      mode === AudioSourceMode.MICROFONE || mode === AudioSourceMode.AMBOS;
    const wantTab =
      mode === AudioSourceMode.ABA_COMPARTILHADA || mode === AudioSourceMode.AMBOS;

    try {
      if (wantMic) {
        if (!navigator.mediaDevices.getUserMedia) {
          throw new Error('getUserMedia não suportado neste navegador.');
        }
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              channelCount: 1,
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
            video: false,
          });
          if (stream.getAudioTracks().length === 0) {
            stream.getTracks().forEach((t) => t.stop());
            throw new Error('Nenhuma faixa de áudio encontrada no microfone.');
          }
          this.micStream = stream;
          stream.getAudioTracks()[0].onended = () => {
            callbacks.onTrackEnded?.('microfone');
          };
        } catch (err) {
          throw mapMediaError(err, 'mic');
        }
      }

      if (wantTab) {
        if (!navigator.mediaDevices.getDisplayMedia) {
          throw new Error('getDisplayMedia não suportado neste navegador.');
        }
        try {
          const displayStream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
          });

          // Nunca enviar ou reter imagens da tela: encerrar e remover todas as faixas de vídeo imediatamente
          for (const vTrack of displayStream.getVideoTracks()) {
            vTrack.stop();
            displayStream.removeTrack(vTrack);
          }

          if (displayStream.getAudioTracks().length === 0) {
            displayStream.getTracks().forEach((t) => t.stop());
            throw new Error(
              'Nenhuma faixa de áudio foi detectada na aba compartilhada. Marque "Compartilhar áudio da guia" ao selecionar a aba.'
            );
          }

          this.tabStream = displayStream;
          displayStream.getAudioTracks()[0].onended = () => {
            callbacks.onTrackEnded?.('aba_compartilhada');
          };
        } catch (err) {
          throw mapMediaError(err, 'tab');
        }
      }

      let audioCtx: AudioContext;
      try {
        audioCtx = new AudioContext({ sampleRate: 16000 });
      } catch {
        audioCtx = new AudioContext();
      }
      this.audioCtx = audioCtx;
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }

      // Barramento combinado com compressor suave e sem roteamento para alto-falantes
      const compressor = audioCtx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.ratio.value = 4;
      this.nodesToDisconnect.push(compressor);

      if (this.micStream) {
        const micSource = audioCtx.createMediaStreamSource(this.micStream);
        const micGain = audioCtx.createGain();
        micGain.gain.value = 1.0;
        micSource.connect(micGain);
        micGain.connect(compressor);
        this.nodesToDisconnect.push(micSource, micGain);
      }

      if (this.tabStream) {
        const tabSource = audioCtx.createMediaStreamSource(this.tabStream);
        const tabGain = audioCtx.createGain();
        tabGain.gain.value = 0.85;
        tabSource.connect(tabGain);
        tabGain.connect(compressor);
        this.nodesToDisconnect.push(tabSource, tabGain);
      }

      // Sink silencioso (ganho 0) para manter grafo Web Audio ativo sem eco
      const silentSink = audioCtx.createGain();
      silentSink.gain.value = 0;
      silentSink.connect(audioCtx.destination);
      this.nodesToDisconnect.push(silentSink);

      const handlePcmFrame = (pcmBuffer: ArrayBuffer, rms: number) => {
        if (this.paused) {
          callbacks.onLevel(0);
          return;
        }
        const level = Math.min(100, Math.round(rms * 350));
        callbacks.onLevel(level);
        callbacks.onAudioChunk(arrayBufferToBase64(pcmBuffer));
      };

      let pipeline: 'AudioWorklet' | 'ScriptProcessor' = 'AudioWorklet';
      if (audioCtx.audioWorklet) {
        try {
          const blob = new Blob([WORKLET_PROCESSOR_CODE], {
            type: 'application/javascript',
          });
          const url = URL.createObjectURL(blob);
          this.workletUrl = url;
          await audioCtx.audioWorklet.addModule(url);

          const worklet = new AudioWorkletNode(audioCtx, 'meeting-pcm-processor', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            channelCount: 1,
          });
          worklet.port.onmessage = (event) => {
            const data = event.data as { pcmBuffer?: ArrayBuffer; rms?: number };
            if (data?.pcmBuffer) {
              handlePcmFrame(data.pcmBuffer, data.rms ?? 0);
            }
          };

          compressor.connect(worklet);
          worklet.connect(silentSink);
          this.workletNode = worklet;
        } catch {
          pipeline = 'ScriptProcessor';
        }
      } else {
        pipeline = 'ScriptProcessor';
      }

      if (pipeline === 'ScriptProcessor') {
        const processor = audioCtx.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (event) => {
          const channelData = event.inputBuffer.getChannelData(0);
          if (channelData.length === 0) return;
          const { buffer, rms } = resampleAndEncodeInt16(
            channelData,
            audioCtx.sampleRate
          );
          handlePcmFrame(buffer, rms);
        };
        compressor.connect(processor);
        processor.connect(silentSink);
        this.processorNode = processor;
      }

      return {
        mode,
        pipeline,
        sampleRate: audioCtx.sampleRate,
        hasMicTrack: Boolean(this.micStream),
        hasTabTrack: Boolean(this.tabStream),
      };
    } catch (err) {
      await this.stop();
      throw err;
    }
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  async stop(): Promise<void> {
    this.paused = false;

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }

    if (this.processorNode) {
      try {
        this.processorNode.onaudioprocess = null;
        this.processorNode.disconnect();
      } catch {
        // ignore
      }
      this.processorNode = null;
    }

    for (const node of this.nodesToDisconnect) {
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    this.nodesToDisconnect = [];

    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
    }

    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      this.micStream = null;
    }

    if (this.tabStream) {
      for (const track of this.tabStream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      this.tabStream = null;
    }

    if (this.audioCtx) {
      await this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }
}
