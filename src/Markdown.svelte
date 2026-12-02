<script lang="ts">
  import DOMPurify from 'dompurify'
  import { marked } from 'marked'
  let { text }: { text: string } = $props()
  const html = $derived(DOMPurify.sanitize(marked.parse(text, { async: false }) as string))
</script>

<div class="md">{@html html}</div>

<style>
  .md :global(p) { margin: 0.3em 0; }
  .md :global(a) { color: var(--accent); }
  .md :global(code) { background: var(--raised); padding: 0 3px; border-radius: 3px; }
</style>
