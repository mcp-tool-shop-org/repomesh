// @ts-check
// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import tailwindcss from '@tailwindcss/vite';

/**
 * Expressive Code plugin adding static keyboard-focusable region semantics
 * to rendered handbook `<pre>` blocks (WCAG 2.2 SC 2.1.1).
 */
function accessiblePrePlugin() {
  /** @param {any} node @param {string} label */
  function visit(node, label) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'element' && node.tagName === 'pre') {
      node.properties = node.properties || {};
      node.properties.tabIndex = 0;
      node.properties.role = 'region';
      node.properties.ariaLabel = label;
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child, label);
    }
  }

  return {
    name: 'accessible-scrollable-pre',
    hooks: {
      /** @param {{ codeBlock: { language?: string }; renderData: { blockAst: any } }} ctx */
      postprocessRenderedBlock({ codeBlock, renderData }) {
        const lang = codeBlock.language && codeBlock.language !== 'plaintext' && codeBlock.language !== 'txt'
          ? `${codeBlock.language} code block`
          : 'Code block';
        visit(renderData.blockAst, lang);
      },
    },
  };
}

export default defineConfig({
  site: 'https://mcp-tool-shop-org.github.io',
  base: '/repomesh',
  integrations: [
    starlight({
      title: 'RepoMesh',
      description: 'RepoMesh handbook',
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/mcp-tool-shop-org/repomesh' },
      ],
      sidebar: [
        { label: 'Handbook', items: [{ autogenerate: { directory: 'handbook' } }] },
      ],
      components: {
        Search: './src/components/Search.astro',
        MarkdownContent: './src/components/MarkdownContent.astro',
      },
      expressiveCode: {
        plugins: [accessiblePrePlugin()],
      },
      customCss: ['./src/styles/starlight-custom.css'],
      disable404Route: true,
    }),
  ],
  vite: { plugins: [tailwindcss()] },
});
