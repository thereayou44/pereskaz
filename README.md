# Пересказчик

**[English below](#english)**

Расширение для Chrome: краткий пересказ статей и YouTube-видео в боковой панели и вопросы по содержимому страницы. Работает с любым OpenAI-совместимым API: OpenRouter, OpenAI, Google Gemini, DeepSeek, Z.ai, MiniMax, Mistral, Groq, xAI, а также с локальными Ollama и LM Studio. Ключ свой, без аккаунтов и подписок.

<img width="1146" height="1316" alt="image" src="https://github.com/user-attachments/assets/b9f37c1e-7281-4bcc-b61c-e0a44d05bb30" />

## Возможности

- **Пересказ в один клик**: суть и 3–7 главных пунктов на русском, даже если статья или видео на другом языке.
- **Вопросы по странице.** Модель отвечает только по материалу и прямо говорит, если ответа в нём нет.
- **YouTube по субтитрам**: берутся субтитры на языке оригинала, таймкоды в пересказе кликабельные и перематывают видео.
- **Любой провайдер.** У каждого свои ключ, модель и адрес. «Проверить ключ» подтягивает список моделей провайдера.
- **Расход на виду**: под каждым ответом модель, токены и стоимость (стоимость показывает только OpenRouter).
- **История**: диалоги по 25 последним страницам хранятся локально.

## Установка

1. Скачайте `pereskaz.zip` из [Releases](../../releases) и распакуйте в постоянную папку. Chrome грузит расширение прямо из неё, удалять её нельзя.
2. Откройте `chrome://extensions` и включите «Режим разработчика» (справа сверху).
3. Нажмите «Загрузить распакованное расширение» и выберите папку с `manifest.json`.
4. Закрепите иконку на панели (пазл → булавка). Панель открывается кликом по иконке или сочетанием **Alt+Shift+S**.
5. В настройках (⚙) выберите провайдера, вставьте ключ и укажите модель.

**Обновление:** замените файлы в той же папке и нажмите ↻ на карточке расширения в `chrome://extensions`. Если загрузить расширение из другой папки, Chrome посчитает его новым, и настройки с историей пропадут.

## Провайдеры

| Провайдер | Адрес API |
|---|---|
| OpenRouter | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` |
| DeepSeek | `https://api.deepseek.com` |
| Z.ai (GLM) | `https://api.z.ai/api/paas/v4` |
| MiniMax | `https://api.minimax.io/v1` |
| Mistral | `https://api.mistral.ai/v1` |
| Groq | `https://api.groq.com/openai/v1` |
| xAI (Grok) | `https://api.x.ai/v1` |
| Ollama | `http://localhost:11434/v1` |
| LM Studio | `http://localhost:1234/v1` |

Любой другой сервис с `POST …/chat/completions` подключается через пункт «Свой (OpenAI-совместимый)». Адрес указывается до `/chat/completions`, обычно он заканчивается на `/v1`.

- Для OpenRouter лучше завести отдельный ключ с лимитом трат: openrouter.ai → Keys → Create key → Credit limit.
- Если провайдер не принимает необязательный параметр (`temperature`, `reasoning_effort`, `stream_options`), расширение повторяет запрос без него.
- **Ollama:** если запросы получают 403, запустите Ollama с переменной `OLLAMA_ORIGINS=chrome-extension://*`.

## Приватность

- Ключи и история хранятся только в браузере (`chrome.storage.local`).
- Текст страницы читается только по нажатию «Пересказать» или при вопросе и отправляется только выбранному провайдеру. Своего сервера, аналитики и трекеров у расширения нет.
- С Ollama или LM Studio данные вообще не покидают компьютер.

## Как это устроено

| Файл | Что делает |
|---|---|
| `sidepanel/extract.js` | Достаёт текст. Статьи — через Mozilla Readability (`lib/`), YouTube — субтитры на языке оригинала. |
| `sidepanel/prompts.js` | Системный промпт, промпт пересказа, сборка материала. |
| `sidepanel/llm.js` | Запросы к OpenAI-совместимому API со стримингом, проверка ключа, список моделей. |
| `sidepanel/providers.js` | Список провайдеров: адреса, подсказки, модели по умолчанию. |
| `sidepanel/sidepanel.js` | Интерфейс, настройки, история, вкладки. |

Сборки нет: чистый JavaScript и Manifest V3, папку можно загружать как есть.

**YouTube.** Прямые ссылки на субтитры (timedtext) без токена отдают пустой ответ. Поэтому расширение делает тот же запрос, которым YouTube загружает панель «Расшифровка» (`/youtubei/v1/get_panel`), но с языком оригинала. Машинный перевод не используется. Запасной вариант — открыть панель расшифровки на странице и прочитать её. Если YouTube что-то поменяет, причина будет в консоли панели: правый клик по панели → «Просмотреть код» → Console, строка `[Пересказчик] субтитры`.

## Ограничения

- Не читает `chrome://`, Chrome Web Store и PDF во встроенном просмотрщике.
- Видео без субтитров не поддерживаются: распознавания речи нет.
- Материал длиннее ~600 тыс. символов обрезается (примерно 10-часовое видео).
- Расширению нужен доступ ко всем сайтам, чтобы читать текущую вкладку по кнопке. Само по себе оно ничего не читает и не отправляет.

## Лицензия

Код расширения — MIT. `lib/Readability.js` — Mozilla Readability, Apache License 2.0 (см. `lib/Readability-LICENSE.md`).

---

## English

**Pereskaz** ("retelling" in Russian) is a Chrome side-panel extension that summarizes articles and YouTube videos and answers questions about the current page. The interface and summaries are in Russian.

**Features**
- One-click summary: the gist plus 3–7 key points, whatever the source language.
- Q&A grounded in the page: the model answers from the material only and says when the answer isn't there.
- YouTube via original-language captions, with clickable timestamps that seek the video.
- Bring your own key: any OpenAI-compatible API (OpenRouter, OpenAI, Gemini, DeepSeek, Z.ai, MiniMax, Mistral, Groq, xAI, a custom endpoint) or local Ollama / LM Studio. Each provider keeps its own key, model and URL; "Check key" fetches the provider's model list.
- Token usage under every answer (cost too, on OpenRouter).
- Local history for the last 25 pages.

**Install**
1. Download `pereskaz.zip` from [Releases](../../releases) and unzip it into a permanent folder.
2. Open `chrome://extensions`, enable Developer mode, click "Load unpacked" and pick the folder containing `manifest.json`.
3. Open the panel with the toolbar icon or **Alt+Shift+S**, then pick a provider, paste your key and set a model in settings (⚙).

**Privacy.** Keys and history stay in `chrome.storage.local`. Page text is read only when you ask for a summary or a question and is sent only to the provider you chose. No own backend, analytics or tracking.

**Tech.** Plain JavaScript, Manifest V3, no build step. Articles are extracted with Mozilla Readability. YouTube captions come from the same request YouTube uses for its transcript panel. Streaming over SSE. Unsupported optional parameters are dropped automatically and the request is retried.

**Limitations.** Can't read `chrome://` pages, the Chrome Web Store or PDFs in Chrome's viewer. Videos without captions aren't supported. Input over ~600k characters is truncated.

**License.** MIT. `lib/Readability.js` is Mozilla Readability, Apache License 2.0.
