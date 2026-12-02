// Провайдеры с OpenAI-совместимым API (POST {baseUrl}/chat/completions).
// Любого другого можно вписать через «Свой (OpenAI-совместимый)».

export const PROVIDERS = [
  {
    id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1',
    keyPlaceholder: 'sk-or-v1-...', keyHint: 'Лучше отдельный ключ с лимитом трат: openrouter.ai → Keys.',
    defaultModel: 'minimax/minimax-m3.1-flash',
    models: ['minimax/minimax-m3.1-flash', 'z-ai/glm-5.3-flash', 'google/gemini-3.1-flash-lite'],
  },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', keyPlaceholder: 'sk-...', keyHint: 'platform.openai.com → API keys.' },
  { id: 'google', name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyHint: 'Ключ из Google AI Studio (aistudio.google.com → Get API key).' },
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', keyPlaceholder: 'sk-...', keyHint: 'platform.deepseek.com → API keys.' },
  { id: 'zai', name: 'Z.ai (GLM)', baseUrl: 'https://api.z.ai/api/paas/v4', keyHint: 'z.ai → API Keys. Для подписки GLM Coding Plan адрес другой: https://api.z.ai/api/coding/paas/v4', defaultModel: 'glm-5.1' },
  { id: 'minimax', name: 'MiniMax', baseUrl: 'https://api.minimax.io/v1', keyHint: 'platform.minimax.io → API Keys.', defaultModel: 'MiniMax-M3.1-Flash' },
  { id: 'mistral', name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', keyHint: 'console.mistral.ai → API keys.' },
  { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', keyPlaceholder: 'gsk_...', keyHint: 'console.groq.com → API Keys.' },
  { id: 'xai', name: 'xAI (Grok)', baseUrl: 'https://api.x.ai/v1', keyPlaceholder: 'xai-...', keyHint: 'console.x.ai → API Keys.' },
  { id: 'ollama', name: 'Ollama (локально)', baseUrl: 'http://localhost:11434/v1', keyOptional: true, keyHint: 'Ключ не нужен. Если ответ 403 — запустите Ollama с OLLAMA_ORIGINS=chrome-extension://*' },
  { id: 'lmstudio', name: 'LM Studio (локально)', baseUrl: 'http://localhost:1234/v1', keyOptional: true, keyHint: 'Ключ не нужен. В LM Studio должен быть запущен сервер (Developer → Start Server).' },
  { id: 'custom', name: 'Свой (OpenAI-совместимый)', baseUrl: '', keyHint: 'Адрес — до /chat/completions, например https://example.com/v1' },
];

export const providerById = id => PROVIDERS.find(p => p.id === id) || PROVIDERS[PROVIDERS.length - 1];

export function isOpenRouter(baseUrl) {
  try { return new URL(baseUrl).hostname.endsWith('openrouter.ai'); } catch { return false; }
}

export function isLocal(baseUrl) {
  try { return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(baseUrl).hostname); } catch { return false; }
}
