import tseslint from 'typescript-eslint';

const nodeOnlyGlobals = ['process', 'Buffer', 'require', '__dirname', '__filename'];
const serviceDependencies = ['node:*', 'playwright', 'sharp', 'undici', 'parse5', 'dotenv', '@supabase/**'];

export default tseslint.config(
  { ignores: ['dist/**', 'output/**', 'node_modules/**'] },
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts', 'scripts/**/*.ts', 'scripts/**/*.mjs', 'tests/**/*.ts'],
    rules: {
      // Strict TypeScript already checks these; DOM queries intentionally use assertions.
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
    },
  },
  {
    // Templates run inside Chromium: only other templates and domain types are allowed.
    files: ['src/templates/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { regex: '^(?!\\.)', message: 'Templates may only import local templates and domain modules.' },
          { group: ['**/commands/**', '**/config/**', '**/services/**', '**/clients/**', '**/renderer/**', '**/utils/**'], message: 'Templates must not depend on Node.js-side layers.' },
          { group: serviceDependencies, message: 'Keep Node.js and service dependencies out of browser code.' },
        ],
      }],
      'no-restricted-globals': ['error', ...nodeOnlyGlobals],
    },
  },
  {
    // The Telegram bot runs in a Supabase Edge Function: web-standard code, the domain and its own API clients only.
    files: ['src/bot/**/*.ts', 'src/clients/telegram/**/*.ts', 'src/clients/github/actions.ts', 'src/clients/google/picture-models.ts', 'src/clients/github/food-library.ts', 'src/clients/cloudflare/model-catalog.ts', 'src/clients/cron-job/schedule.ts', 'src/clients/supabase/{public-json,spend,posts,drawn-foods}.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { regex: '^(?!(\\./|(\\.\\./)?\\.\\./domain/|\\.\\./clients/telegram/|\\.\\./clients/github/(actions|food-library)\\.js$|\\.\\./clients/cloudflare/model-catalog\\.js$|\\.\\./clients/kmou/menu-reader\\.js$|\\.\\./clients/google/picture-models\\.js$|\\.\\./clients/supabase/(spend|posts|drawn-foods)\\.js$|\\.\\./clients/cron-job/schedule\\.js$))', message: 'The bot may only import the domain and its own Telegram, GitHub, school menu, model catalog, public record and cron-job.org clients.' },
        ],
      }],
      'no-restricted-globals': ['error', ...nodeOnlyGlobals],
    },
  },
  {
    // The domain layer is pure: data contracts and calculations only.
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { regex: '^(?!\\./)', message: 'Domain modules may only import other domain modules.' },
        ],
      }],
      'no-restricted-globals': ['error', 'document', 'window', ...nodeOnlyGlobals],
    },
  },
);
