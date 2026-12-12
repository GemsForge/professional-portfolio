# Remove the vendored shadcn components (#286)

- **Status:** decided by the owner, 12 Dec 2026
- **Story:** #286

## Decision
Remove the vendored shadcn layer and everything that only it used. The site keeps one source of components: its own `components/` and the GemsForge site system in Figma (Ltq7jh9XbQjo300xLkXXGw), which already defines Toast, Tooltip and Dialog.

## Why
- Nothing rendered it. The only import outside `components/ui/` was `components/connector-error.tsx`, and nothing imported that.
- It was off-brand: Arial, #171717 and its own colour and radius tokens, not the site-theme tokens.
- `app/globals.css`, which loaded Tailwind and the shadcn base CSS, was not imported by any page, so Tailwind produced no output either.
- Keeping it would mean restyling about 60 components to site-theme tokens before any could be used.

## Options considered
| Option | Result |
|---|---|
| Remove all (chosen) | One component source; smaller install; no unused CSS pipeline |
| Keep as the base of the UI library | Needs a full restyle to site-theme tokens first |
| Keep a few (Dialog, Tooltip, Sonner) | Same restyle work for those; the site already has its own dialog and toasts |

## What was removed
- `components/ui/` (61 files, about 360 KB), `components/connector-error.tsx`, `hooks/use-mobile.ts`, `lib/utils.ts` (`cn`), `components.json`.
- `app/globals.css`, `vendor/shadcn-tailwind-4.13.0.css` and its licence file, `postcss.config.mjs`.
- The ESLint override for the vendored files.
- Packages: `@base-ui/react`, `@hookform/resolvers`, `@shadcn/react`, `class-variance-authority`, `clsx`, `cmdk`, `date-fns`, `embla-carousel-react`, `input-otp`, `lucide-react`, `next-themes`, `radix-ui`, `react-day-picker`, `react-hook-form`, `react-resizable-panels`, `recharts`, `sonner`, `tailwind-merge`, `vaul`; dev: `@tailwindcss/postcss`, `tailwindcss`, `tw-animate-css`.

Kept: `zod` (connector code), `simple-icons` (Dev Wiki and project cards). Studio icons are inline Lucide path data in `lib/studio-icons.ts`, with no package.

## If a component kit is wanted later
Build it in GemsForge/ui on the site-theme tokens, rather than re-vendoring shadcn here.
