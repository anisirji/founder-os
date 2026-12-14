/** Subset of Electron's systemPreferences (macOS). */
export interface MediaAccessLike {
  getMediaAccessStatus(
    mediaType: 'microphone',
  ): 'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown';
  askForMediaAccess(mediaType: 'microphone'): Promise<boolean>;
}

/** Opens System Settings → Privacy & Security → Microphone (use shell.openExternal). */
export const MIC_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone';

export type MicAccess = 'granted' | 'denied' | 'restricted';

/**
 * macOS only prompts once ('not-determined'). After a denial the app cannot
 * re-prompt; the user must enable it in System Settings.
 * The prompt text comes from Info.plist NSMicrophoneUsageDescription — without
 * it macOS kills the app on the request (see README → electron-builder).
 */
export async function ensureMicrophoneAccess(media: MediaAccessLike): Promise<MicAccess> {
  const status = media.getMediaAccessStatus('microphone');
  switch (status) {
    case 'granted':
    case 'unknown': // non-macOS / not applicable
      return 'granted';
    case 'not-determined':
      return (await media.askForMediaAccess('microphone')) ? 'granted' : 'denied';
    case 'restricted':
      return 'restricted';
    case 'denied':
    default:
      return 'denied';
  }
}
