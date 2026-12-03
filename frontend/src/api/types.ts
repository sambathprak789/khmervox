// Shapes returned by the backend. Mirrors spec section 5.2.

export type HealthStatus = 'ok' | 'loading' | 'error';

export interface Health {
  status: HealthStatus;
  engine: 'voxcpm' | 'fake';
  model: string;
  model_loaded: boolean;
  error: string | null;
  gpu: string | null;
  gpu_memory_used_mb: number | null;
  gpu_memory_total_mb: number | null;
  disk_free_gb: number;
  sample_rate: number | null;
  device: 'cuda' | 'cpu' | null;
  gpu_busy: boolean;
  limits: Limits;
}

export interface Limits {
  max_text_chars: number;
  max_upload_mb: number;
  max_json_mb: number;
  max_scripts: number;
}

/** Defaults from the spec (5.4, 6.4), used until /health has answered. */
export const DEFAULT_LIMITS: Limits = {
  max_text_chars: 1000,
  max_upload_mb: 20,
  max_json_mb: 5,
  max_scripts: 5000,
};

export type ScriptStatus = 'pending' | 'running' | 'done' | 'error';
export type VoiceMode = 'clone' | 'clone_transcript' | 'design';
export type JobStatus = 'queued' | 'running' | 'finished';

export interface Counts {
  pending: number;
  running: number;
  done: number;
  error: number;
  total: number;
}

export interface Sample {
  id: string;
  transcript: string | null;
  duration_sec: number;
  warning: string | null;
  uploaded_at: string;
  /** upload = uploaded file · generated = "Save as sample" · auto = batch voice design · copy = "Use saved…" */
  source: 'upload' | 'generated' | 'auto' | 'copy';
}

export interface Script {
  output: string;
  text: string;
  status: ScriptStatus;
  error: string | null;
  mode: VoiceMode | null;
  duration_sec: number | null;
  attempts: number;
  finished_at: string | null;
}

/** A scene of a batch job: a folder in the ZIP and one voice. */
export interface Scene {
  scene: string;
  description: string | null;
  /** The "speaker" from the JSON: id of a saved reference voice, or null. */
  speaker: string | null;
  /** The voice id actually used: "speaker", or auto_<scene> (spec 5.3). */
  speaker_id: string;
  seed: number | null;
  mode: VoiceMode | null;
  counts: Counts;
  scripts: Script[];
}

export interface Job {
  job_id: string;
  created_at: string;
  status: JobStatus;
  progress: number;
  counts: Counts;
  scenes: Scene[];
}

/** Error body used by every backend endpoint. */
export interface ErrorBody {
  error: string;
  details?: string[];
}

export type TaskStatus = 'pending' | 'running' | 'done' | 'error';

/** GET /tts/tasks/{task_id} */
export interface TaskInfo {
  task_id: string;
  kind: string;
  status: TaskStatus;
  error: string | null;
  elapsed_sec: number;
  duration_sec: number | null;
  filename: string;
}

/** Largest seed accepted by the backend (2^31 - 1). */
export const MAX_SEED = 2147483647;
