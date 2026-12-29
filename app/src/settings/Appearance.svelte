<script lang="ts">
import MonitorIcon from "@lucide/svelte/icons/monitor";
import MoonIcon from "@lucide/svelte/icons/moon";
import SunIcon from "@lucide/svelte/icons/sun";
import Row from "$lib/components/Row.svelte";
import * as ToggleGroup from "$lib/components/ui/toggle-group/index.js";
import { setTheme, type Theme, theme } from "../theme.svelte";
</script>

<Row title="Theme" about="System follows your device. Kept in this browser.">
  <!-- Pressing the chosen one again sends "": one is always on. -->
  <ToggleGroup.Root
    type="single"
    variant="outline"
    aria-label="Theme"
    bind:value={() => theme.value, (v) => setTheme((v || theme.value) as Theme)}
  >
    <ToggleGroup.Item value="system" class="gap-1.5 px-3!"><MonitorIcon /> System</ToggleGroup.Item>
    <ToggleGroup.Item value="light" class="gap-1.5 px-3!"><SunIcon /> Light</ToggleGroup.Item>
    <ToggleGroup.Item value="dark" class="gap-1.5 px-3!"><MoonIcon /> Dark</ToggleGroup.Item>
  </ToggleGroup.Root>
</Row>
