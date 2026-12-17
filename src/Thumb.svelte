<script lang="ts">
  import { hostColor, initial } from './lib/look'

  let { image, host, size = 44 }: { image: string | undefined; host: string; size?: number } = $props()
  let broken = $state<string>()
</script>

<span class="thumb" style:width="{size}px" style:height="{size}px" style:background={hostColor(host)} style:font-size="{size * 0.42}px">
  {#if image && broken !== image}
    <img src={image} alt="" decoding="async" referrerpolicy="no-referrer" draggable="false" onerror={() => (broken = image)}
      onload={(event) => { if ((event.currentTarget as HTMLImageElement).naturalWidth < 16) broken = image }} />
  {:else}
    {initial(host)}
  {/if}
</span>

<style>
  .thumb {
    flex: none;
    display: grid;
    place-items: center;
    border-radius: 7px;
    overflow: hidden;
    color: rgba(255, 255, 255, 0.72);
    font-weight: 700;
    user-select: none;
  }

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
</style>
