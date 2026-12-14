/**
 * Menu-bar dropdown contract (DECISIONS §18). Each item runs the named command with input `{}` and
 * actor 'user'. Domains implement these commands; until one exists the item shows "not available yet".
 */
export const TRAY_COMMANDS = {
  pause: 'pause_session', // sessions domain
  resume: 'resume_session', // sessions domain (shown instead of Pause while paused)
  finish: 'stop_session', // sessions domain (finish current task/session)
  skip: 'skip_current_block', // sessions/plan domain
  voiceDump: 'start_voice_capture', // inbox domain (quick voice dump)
  captureThought: 'open_quick_capture', // inbox domain (quick text capture window)
} as const;

/** What the dropdown shows. Set via getPlatform().setTrayStatus(). */
export interface TrayStatus {
  /** e.g. "Interview prep" (null = nothing running) */
  currentTask: string | null;
  /** e.g. "0:35 / 1:00" */
  elapsed?: string | null;
  running: boolean;
}
