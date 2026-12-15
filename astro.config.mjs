// @ts-check
import { defineConfig } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';

import sitemap from '@astrojs/sitemap';

// https://astro.build/config
export default defineConfig({
  vite: {
    plugins: [tailwindcss()]
  },

  // The band list is a tab of the posters page; /bands opens it.
  redirects: {
    '/bands': '/posters/#bands'
  },

  integrations: [
    // /admin-helper is an internal CSV-row generator — it carries a `noindex`
    // meta tag, so keep it out of the sitemap rather than advertising it.
    // /bands is only a redirect to the posters page.
    sitemap({ filter: (page) => !page.includes('/admin-helper') && !page.includes('/bands') })
  ],
  site: "https://stoa60.net"
});
