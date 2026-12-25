import { defineConfig } from '@vite-pwa/assets-generator/config';

export default defineConfig({
  headLinkOptions: {
    preset: 'reuse',
  },
  preset: {
    transparent: {
      sizes: [64, 192, 512],
      favicons: [[48, 'favicon-48.png'], [64, 'favicon.png']],
    },
    // Maskable and Apple icons are cropped by the OS, so they get the ink tile colour as a
    // full-bleed background; the icon's own rounded corners then disappear into it.
    maskable: {
      sizes: [512],
      padding: 0.1,
      resizeOptions: { background: '#07090D' },
    },
    apple: {
      sizes: [180],
      padding: 0.1,
      resizeOptions: { background: '#07090D' },
    },
  },
  images: ['public/icon.svg'],
});
