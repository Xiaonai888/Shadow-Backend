import {useEffect, useRef} from 'react';
import {Alert, AppState} from 'react-native';
import * as Updates from 'expo-updates';
import {useAppState} from '../core/AppState';

const MIN_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const messages = {
  km: ['Shadow មានកំណែថ្មី', 'ទាញយករួចហើយ។ បើក App ឡើងវិញដើម្បីប្រើកំណែថ្មី។', 'ពេលក្រោយ', 'បើកឡើងវិញ'],
  en: ['Shadow update ready', 'An update is downloaded. Restart the app to apply it.', 'Later', 'Restart'],
  zh: ['Shadow 更新已就绪', '更新已下载。重新启动应用即可使用新版本。', '稍后', '重新启动'],
  ja: ['Shadowの更新が完了しました', '更新をダウンロードしました。再起動して適用します。', '後で', '再起動'],
  ko: ['Shadow 업데이트 준비 완료', '업데이트 다운로드가 완료되었습니다. 앱을 다시 시작해 적용하세요.', '나중에', '다시 시작'],
} as const;

/**
 * No polling. Check on initial foreground and subsequent returns at most
 * once every ten minutes. Never restart without user confirmation (the user
 * may be reading an episode or editing a draft).
 *
 * No Supabase/Render requests are made by this component.
 */
export function AutoUpdateGate() {
  const {language} = useAppState();
  const languageRef = useRef(language);
  const busy = useRef(false);
  const lastAttempt = useRef(0);
  const prompted = useRef(false);
  languageRef.current = language;

  useEffect(() => {
    if (__DEV__ || !Updates.isEnabled) return;
    let mounted = true;

    async function check() {
      if (!mounted || busy.current || prompted.current) return;
      if (AppState.currentState !== 'active') return;
      const now = Date.now();
      if (now - lastAttempt.current < MIN_CHECK_INTERVAL_MS) return;
      lastAttempt.current = now;
      busy.current = true;
      try {
        const result = await Updates.checkForUpdateAsync();
        if (!result.isAvailable || !mounted) return;
        await Updates.fetchUpdateAsync();
        if (!mounted) return;
        prompted.current = true;
        const [title, body, later, restart] = messages[languageRef.current] ?? messages.en;
        Alert.alert(title, body, [
          {text: later, style: 'cancel'},
          {text: restart, onPress: () => { void Updates.reloadAsync().catch(() => {}); }},
        ]);
      } catch {
        // Network errors and unreachable OTA services must not block reading.
      } finally {
        busy.current = false;
      }
    }

    void check();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void check();
    });
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);
  return null;
}
