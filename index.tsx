/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
import { GoogleGenAI, Type, Modality } from '@google/genai';

// --- DOM Element Selection ---
const form = document.getElementById('generator-form') as HTMLFormElement;
const generateBtn = document.getElementById('generate-btn') as HTMLButtonElement;
const loader = document.getElementById('loader') as HTMLDivElement;
const loaderMessage = document.getElementById('loader-message') as HTMLParagraphElement;
const resultsPlaceholder = document.getElementById('results-placeholder') as HTMLDivElement;
const resultsGrid = document.getElementById('results-grid') as HTMLDivElement;
const referenceImageInput = document.getElementById('reference-image') as HTMLInputElement;
const imagePreviewContainer = document.getElementById('image-preview-container') as HTMLDivElement;
const imagePreview = document.getElementById('image-preview') as HTMLImageElement;
const removeImageBtn = document.getElementById('remove-image-btn') as HTMLButtonElement;
const lightbox = document.getElementById('lightbox') as HTMLDivElement;
const lightboxImage = document.getElementById('lightbox-image') as HTMLImageElement;
const lightboxClose = document.getElementById('lightbox-close') as HTMLSpanElement;


// --- State ---
let isLoading = false;
let referenceImage: { mimeType: string, data: string } | null = null;


// --- Gemini API Initialization ---
const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });


// --- Helper Functions ---
/**
 * Converts a File object to a Base64 encoded string.
 * @param file The file to convert.
 * @returns A promise that resolves with the Base64 string.
 */
const fileToBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve((reader.result as string).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

const displayError = (message: string) => {
    resultsGrid.innerHTML = `<p style="color: #ff4d4d;">${message}</p>`;
}

// --- Event Handlers ---
referenceImageInput.addEventListener('change', async (event) => {
    const files = (event.target as HTMLInputElement).files;
    if (files && files.length > 0) {
        const file = files[0];
        try {
            const base64Data = await fileToBase64(file);
            referenceImage = { mimeType: file.type, data: base64Data };
            imagePreview.src = URL.createObjectURL(file);
            imagePreviewContainer.classList.remove('hidden');
        } catch (error) {
            console.error('Ошибка конвертации файла в base64:', error);
            displayError('Не удалось обработать референтное изображение.');
            referenceImage = null;
        }
    }
});

removeImageBtn.addEventListener('click', () => {
    referenceImageInput.value = ''; // Reset file input
    referenceImage = null;
    imagePreview.src = '#';
    imagePreviewContainer.classList.add('hidden');
});

lightboxClose.addEventListener('click', () => lightbox.classList.add('hidden'));
lightbox.addEventListener('click', (e) => {
    // Close only if clicking the background overlay itself
    if (e.target === lightbox) {
        lightbox.classList.add('hidden');
    }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (isLoading) return;

  // --- Start Loading State ---
  isLoading = true;
  generateBtn.disabled = true;
  loader.classList.remove('hidden');
  loaderMessage.textContent = 'Анализ сценария и генерация промптов...';
  resultsPlaceholder.classList.add('hidden');
  resultsGrid.innerHTML = ''; // Clear previous results just once

  const formData = new FormData(form);
  const script = formData.get('script') as string;
  const style = formData.get('style') as string;
  const brandConstraints = formData.get('brand-constraints') as string;
  const negativePrompts = formData.get('negative-prompts') as string;
  const shotsCount = parseInt(formData.get('shots-count') as string, 10);
  const aspectRatio = formData.get('aspect-ratio') as '9:16' | '16:9' | '4:3' | '3:4' | '1:1';

  try {
    // --- 1. Generate prompts from the script ---
    const promptGenerationPrompt = `
      Ты профессиональный художник-раскадровщик. Основываясь на следующем сценарии и творческом задании, сгенерируй список из ${shotsCount} уникальных промптов для ключевых кадров. Каждый промпт должен быть кратким, но детальным визуальным описанием для AI-генератора изображений.

      **Ключевые инструкции по созданию промптов:**
      - **Безопасность прежде всего:** Все промпты должны быть абсолютно безопасными для любой аудитории (SFW), избегать двусмысленности и любых тем, которые могут быть восприняты как чувствительные или нарушающие политику безопасности.
      - **Визуальная четкость:** Промпты должны описывать конкретные, ясные визуальные сцены.

      **Сценарий/Описание:**
      ${script}

      **Художественный стиль:**
      ${style}

      **Ограничения бренда (если есть):**
      ${brandConstraints || 'Нет'}

      **Негативные промпты (чего следует избегать):**
      ${negativePrompts || 'Нет'}

      Предоставь результат в виде JSON-объекта, который строго соответствует этой схеме. Не включай никакой другой текст или форматирование markdown.
    `;

    const promptResponse = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: promptGenerationPrompt,
        config: {
            responseMimeType: 'application/json',
            responseSchema: {
                type: Type.OBJECT,
                properties: {
                    frames: {
                        type: Type.ARRAY,
                        items: {
                            type: Type.OBJECT,
                            properties: {
                                frame: { type: Type.NUMBER },
                                prompt: { type: Type.STRING },
                            },
                            required: ["frame", "prompt"]
                        },
                    },
                },
                required: ["frames"]
            },
        },
    });

    const { frames } = JSON.parse(promptResponse.text);

    if (!frames || frames.length === 0) {
        throw new Error('Не удалось сгенерировать промпты из сценария.');
    }

    // --- 2. Generate images for each prompt ---
    for (let i = 0; i < frames.length; i++) {
        const frame = frames[i];
        loaderMessage.textContent = `Генерация кадра ${i + 1} из ${frames.length}...`;

        try {
            let imageUrl: string;
            
            if (referenceImage) {
                // --- Image Editing flow with reference ---
                const response = await ai.models.generateContent({
                    model: 'gemini-2.5-flash-image-preview',
                    contents: {
                        parts: [
                            { inlineData: referenceImage },
                            { text: `Сцена на основе референса: ${frame.prompt}` },
                        ],
                    },
                    config: {
                        responseModalities: [Modality.IMAGE, Modality.TEXT],
                    },
                });
                const imagePart = response.candidates?.[0]?.content.parts.find(p => p.inlineData);
                if (!imagePart?.inlineData) {
                     throw new Error('API не вернул изображение. Возможно, запрос был заблокирован из-за настроек безопасности.');
                }
                const base64ImageBytes = imagePart.inlineData.data;
                const imageMimeType = imagePart.inlineData.mimeType;
                imageUrl = `data:${imageMimeType};base64,${base64ImageBytes}`;

            } else {
                // --- Text-to-Image flow ---
                const response = await ai.models.generateImages({
                    model: 'imagen-4.0-generate-001',
                    prompt: frame.prompt,
                    config: {
                      numberOfImages: 1,
                      aspectRatio: aspectRatio,
                    },
                });

                if (!response.generatedImages || response.generatedImages.length === 0) {
                    throw new Error('API не вернул изображение. Возможно, запрос был заблокирован из-за настроек безопасности.');
                }

                const base64ImageBytes = response.generatedImages[0].image.imageBytes;
                imageUrl = `data:image/png;base64,${base64ImageBytes}`;
            }


            // --- 3. Display the generated frame ---
            const resultItem = document.createElement('div');
            resultItem.className = 'result-item';

            const img = document.createElement('img');
            img.src = imageUrl;
            img.alt = `Сгенерированный кадр ${frame.frame}: ${frame.prompt}`;
            // Set aspect ratio from form for consistent grid layout
            const [w, h] = aspectRatio.split(':');
            img.style.aspectRatio = `${w} / ${h}`;
            img.addEventListener('click', () => {
                lightboxImage.src = img.src;
                lightbox.classList.remove('hidden');
            });

            const metadata = document.createElement('div');
            metadata.className = 'metadata';
            metadata.innerHTML = `
                <h3>Кадр ${frame.frame}</h3>
                <p>${frame.prompt}</p>
            `;

            const downloadBtn = document.createElement('button');
            downloadBtn.className = 'download-btn';
            downloadBtn.title = 'Скачать кадр';
            downloadBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
            downloadBtn.onclick = (e) => {
                e.stopPropagation(); // Prevent opening lightbox
                const a = document.createElement('a');
                a.href = imageUrl;
                a.download = `frame_${String(frame.frame).padStart(2, '0')}.png`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
            };

            resultItem.appendChild(img);
            resultItem.appendChild(metadata);
            resultItem.appendChild(downloadBtn);
            resultsGrid.appendChild(resultItem);

        } catch (frameError) {
             console.error(`Ошибка при генерации кадра ${frame.frame}:`, frameError);
            // --- Display an error for this specific frame ---
            const errorItem = document.createElement('div');
            errorItem.className = 'result-item error-item';
            const detailedErrorMessage = `Промпт, сгенерированный для этого кадра, мог быть заблокирован фильтрами безопасности. Попробуйте скорректировать основной сценарий, чтобы избежать двусмысленных или потенциально чувствительных тем.`;
            
            errorItem.innerHTML = `
              <div class="metadata">
                <h3>Кадр ${frame.frame} - Ошибка генерации</h3>
                <p>${detailedErrorMessage}</p>
                <p class="error-prompt-details" title="${frame.prompt}"><strong>Отклоненный промпт:</strong> ${frame.prompt}</p>
              </div>
            `;
            resultsGrid.appendChild(errorItem);
            continue; // Continue to the next frame
        }
    }

    // --- End Loading State (Success) ---
    isLoading = false;
    generateBtn.disabled = false;
    loader.classList.add('hidden');

  } catch (error) {
    console.error('Ошибка во время генерации:', error);
    // --- End Loading State (Error) ---
    isLoading = false;
    generateBtn.disabled = false;
    loader.classList.add('hidden');
    displayError(`Произошла ошибка: ${error instanceof Error ? error.message : String(error)}`);
  }
});