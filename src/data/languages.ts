export interface LanguageOption {
  code: string;
  name: string;
  nativeName: string;
  family: string;
  liveTranslateSupported: boolean;
}

export const WORLD_LANGUAGES: LanguageOption[] = [
  { code: 'en', name: 'English', nativeName: 'English', family: 'Indo-European', liveTranslateSupported: true },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', family: 'Indo-Aryan', liveTranslateSupported: true },
  { code: 'ne', name: 'Nepali', nativeName: 'नेपाली', family: 'Indo-Aryan', liveTranslateSupported: true },
  { code: 'es', name: 'Spanish', nativeName: 'Español', family: 'Romance', liveTranslateSupported: true },
  { code: 'fr', name: 'French', nativeName: 'Français', family: 'Romance', liveTranslateSupported: true },
  { code: 'de', name: 'German', nativeName: 'Deutsch', family: 'Germanic', liveTranslateSupported: true },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', family: 'Japonic', liveTranslateSupported: true },
  { code: 'ko', name: 'Korean', nativeName: '한국어', family: 'Koreanic', liveTranslateSupported: true },
  { code: 'zh', name: 'Mandarin Chinese', nativeName: '中文', family: 'Sino-Tibetan', liveTranslateSupported: true },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', family: 'Afroasiatic', liveTranslateSupported: true },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', family: 'Romance', liveTranslateSupported: true },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', family: 'Slavic', liveTranslateSupported: true },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', family: 'Indo-Aryan', liveTranslateSupported: true },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', family: 'Dravidian', liveTranslateSupported: true },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', family: 'Dravidian', liveTranslateSupported: true },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', family: 'Indo-Aryan', liveTranslateSupported: true },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', family: 'Indo-Aryan', liveTranslateSupported: true },
  { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', family: 'Indo-Aryan', liveTranslateSupported: true },
  { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી', family: 'Indo-Aryan', liveTranslateSupported: true },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', family: 'Romance', liveTranslateSupported: true },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands', family: 'Germanic', liveTranslateSupported: true },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', family: 'Turkic', liveTranslateSupported: true },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', family: 'Austroasiatic', liveTranslateSupported: true },
  { code: 'th', name: 'Thai', nativeName: 'ไทย', family: 'Kra-Dai', liveTranslateSupported: true },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia', family: 'Austronesian', liveTranslateSupported: true },
  { code: 'sw', name: 'Swahili', nativeName: 'Kiswahili', family: 'Niger-Congo', liveTranslateSupported: true },
  { code: 'pl', name: 'Polish', nativeName: 'Polski', family: 'Slavic', liveTranslateSupported: true },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська', family: 'Slavic', liveTranslateSupported: true },
  { code: 'el', name: 'Greek', nativeName: 'Ελληνικά', family: 'Hellenic', liveTranslateSupported: true },
  { code: 'he', name: 'Hebrew', nativeName: 'עברית', family: 'Afroasiatic', liveTranslateSupported: true },
  { code: 'new', name: 'Newari (Nepal Bhasa)', nativeName: 'नेपाल भाषा', family: 'Sino-Tibetan', liveTranslateSupported: false },
  { code: 'mai', name: 'Maithili', nativeName: 'मैथिली', family: 'Indo-Aryan', liveTranslateSupported: false },
  { code: 'bho', name: 'Bhojpuri', nativeName: 'भोजपुरी', family: 'Indo-Aryan', liveTranslateSupported: false },
  { code: 'sa', name: 'Sanskrit', nativeName: 'संस्कृतम्', family: 'Indo-Aryan', liveTranslateSupported: false },
  { code: 'bo', name: 'Tibetan', nativeName: 'བོད་སྐད', family: 'Sino-Tibetan', liveTranslateSupported: false },
  { code: 'qu', name: 'Quechua', nativeName: 'Runa Simi', family: 'Quechuan', liveTranslateSupported: false },
  { code: 'nv', name: 'Navajo', nativeName: 'Diné bizaad', family: 'Na-Dené', liveTranslateSupported: false },
  { code: 'zu', name: 'Zulu', nativeName: 'isiZulu', family: 'Niger-Congo', liveTranslateSupported: false },
  { code: 'yo', name: 'Yoruba', nativeName: 'Yorùbá', family: 'Niger-Congo', liveTranslateSupported: false },
  { code: 'mi', name: 'Māori', nativeName: 'Te Reo Māori', family: 'Austronesian', liveTranslateSupported: false },
  { code: 'is', name: 'Icelandic', nativeName: 'Íslenska', family: 'Germanic', liveTranslateSupported: true },
  { code: 'fi', name: 'Finnish', nativeName: 'Suomi', family: 'Uralic', liveTranslateSupported: true },
  { code: 'no', name: 'Norwegian', nativeName: 'Norsk', family: 'Germanic', liveTranslateSupported: true },
  { code: 'sv', name: 'Swedish', nativeName: 'Svenska', family: 'Germanic', liveTranslateSupported: true },
];

export const TOTAL_LIVING_LANGUAGES = 7170;
