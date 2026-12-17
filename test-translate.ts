import { config } from 'dotenv';
config();

import { translateText } from './src/ai/flows/translate-text';

async function test() {
  console.log("Running translation test with gemini-2.5-flash...");
  try {
    const result = await translateText({
      question: "According to Newton's First Law of Motion, an object at rest will stay at rest.",
      answers: [
        { id: "1", text: "An unbalanced force" },
        { id: "2", text: "A balanced force" }
      ],
      targetLanguage: "Hindi"
    });
    console.log("Translation success!");
    console.log("Result:", JSON.stringify(result, null, 2));
  } catch (error) {
    console.error("Translation failed with error:", error);
  }
}

test();
