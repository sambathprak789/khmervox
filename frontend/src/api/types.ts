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
}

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

export interface Speaker {
  speaker: string;
  description: string | null;
  sample: string | null;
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
  speakers: Speaker[];
}

/** Error body used by every backend endpoint. */
export interface ErrorBody {
  error: string;
  details?: string[];
}
