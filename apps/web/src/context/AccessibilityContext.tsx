import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';

export type TextScale = 'normal' | 'large' | 'xlarge';

interface StoredPrefs {
  textScale: TextScale;
  highContrast: boolean;
  language: 'en' | 'hi';
  languageChosen: boolean;
  emergencyAcknowledged: boolean;
}

const DEVICE_KEY = 'saathi_prefs_device_v1';

const DEFAULT_PREFS: StoredPrefs = {
  textScale: 'normal',
  highContrast: false,
  language: 'en',
  languageChosen: false,
  emergencyAcknowledged: false,
};

function readPrefs(key: string): StoredPrefs | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPrefs>;
    return {
      textScale:
        parsed.textScale === 'large' || parsed.textScale === 'xlarge'
          ? parsed.textScale
          : 'normal',
      highContrast: Boolean(parsed.highContrast),
      language: parsed.language === 'hi' ? 'hi' : 'en',
      languageChosen: Boolean(parsed.languageChosen),
      emergencyAcknowledged: Boolean(parsed.emergencyAcknowledged),
    };
  } catch {
    return null;
  }
}

function writePrefs(key: string, prefs: StoredPrefs): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

interface AccessibilityContextValue {
  textScale: TextScale;
  setTextScale: (scale: TextScale) => void;
  /** Backwards-compatible boolean & toggle */
  largeText: boolean;
  toggleLargeText: () => void;
  highContrast: boolean;
  setHighContrast: (enabled: boolean) => void;
  language: 'en' | 'hi';
  setLanguage: (lang: 'en' | 'hi', markChosen?: boolean) => void;
  languageChosen: boolean;
  emergencyAcknowledged: boolean;
  acknowledgeEmergencyNotice: () => void;
  emergencySheetOpen: boolean;
  setEmergencySheetOpen: (open: boolean) => void;
  bindAccountKey: (userId: string | null) => void;
}

const AccessibilityContext = createContext<AccessibilityContextValue | undefined>(undefined);

export function AccessibilityProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  const [accountId, setAccountId] = useState<string | null>(null);
  const [emergencySheetOpen, setEmergencySheetOpen] = useState(false);

  const [prefs, setPrefs] = useState<StoredPrefs>(() => {
    if (typeof window === 'undefined') return DEFAULT_PREFS;
    return readPrefs(DEVICE_KEY) ?? DEFAULT_PREFS;
  });

  const persist = useCallback(
    (next: StoredPrefs) => {
      writePrefs(DEVICE_KEY, next);
      if (accountId) {
        writePrefs(`saathi_prefs_user_${accountId}`, next);
      }
    },
    [accountId],
  );

  // Sync DOM attributes & i18next immediately on change
  useEffect(() => {
    const html = document.documentElement;
    html.dataset.textScale = prefs.textScale;
    html.dataset.largeText = prefs.textScale !== 'normal' ? 'true' : 'false';
    html.dataset.highContrast = prefs.highContrast ? 'true' : 'false';
    html.lang = prefs.language;
    if (i18n.language !== prefs.language) {
      void i18n.changeLanguage(prefs.language);
    }
  }, [prefs, i18n]);

  const updatePrefs = useCallback(
    (updater: (prev: StoredPrefs) => StoredPrefs) => {
      setPrefs((prev) => {
        const next = updater(prev);
        persist(next);
        return next;
      });
    },
    [persist],
  );

  const bindAccountKey = useCallback((userId: string | null) => {
    setAccountId(userId);
    if (!userId) return;
    const accountPrefs = readPrefs(`saathi_prefs_user_${userId}`);
    if (accountPrefs) {
      setPrefs(accountPrefs);
      writePrefs(DEVICE_KEY, accountPrefs);
    } else {
      setPrefs((cur) => {
        writePrefs(`saathi_prefs_user_${userId}`, cur);
        return cur;
      });
    }
  }, []);

  return (
    <AccessibilityContext.Provider
      value={{
        textScale: prefs.textScale,
        setTextScale: (textScale) => updatePrefs((p) => ({ ...p, textScale })),
        largeText: prefs.textScale !== 'normal',
        toggleLargeText: () =>
          updatePrefs((p) => ({
            ...p,
            textScale: p.textScale === 'normal' ? 'large' : 'normal',
          })),
        highContrast: prefs.highContrast,
        setHighContrast: (highContrast) => updatePrefs((p) => ({ ...p, highContrast })),
        language: prefs.language,
        setLanguage: (language, markChosen = true) =>
          updatePrefs((p) => ({
            ...p,
            language,
            languageChosen: markChosen ? true : p.languageChosen,
          })),
        languageChosen: prefs.languageChosen,
        emergencyAcknowledged: prefs.emergencyAcknowledged,
        acknowledgeEmergencyNotice: () =>
          updatePrefs((p) => ({ ...p, emergencyAcknowledged: true })),
        emergencySheetOpen,
        setEmergencySheetOpen,
        bindAccountKey,
      }}
    >
      {children}
    </AccessibilityContext.Provider>
  );
}

export function useOptionalAccessibility(): AccessibilityContextValue | undefined {
  return useContext(AccessibilityContext);
}

export function useAccessibility(): AccessibilityContextValue {
  const ctx = useContext(AccessibilityContext);
  if (!ctx) {
    throw new Error('useAccessibility must be used inside AccessibilityProvider');
  }
  return ctx;
}
