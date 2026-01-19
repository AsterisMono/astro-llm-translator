// @ts-check
import { defineConfig } from 'astro/config';
import llmTranslator from './src/integration/index.ts';

// https://astro.build/config
export default defineConfig({
  integrations: [
    llmTranslator({
      sourceLang: 'en',
      targetLangs: ['es', 'fr'],
      contentDir: 'src/content/docs'
    })
  ]
});
