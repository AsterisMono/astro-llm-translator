/// <reference types="vitest" />
import { getViteConfig } from 'astro/config';

export default getViteConfig({
  test: {
    // Vitest configuration
    includeSource: ['src/**/*.{js,ts}'],
  },
});
