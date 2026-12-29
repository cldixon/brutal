<script lang="ts">
import type { Status } from "@brutal-ai/schema/constants";
import { Badge } from "$lib/components/ui/badge/index.js";
import { words } from "../api";

// Solid while it needs someone, outlined while it is in hand, grey once it is over.
const LOOK: Record<Status, "default" | "outline" | "secondary"> = {
  new: "default",
  triaged: "outline",
  linked: "outline",
  fixed: "secondary",
  verified: "secondary",
  wont_fix: "secondary",
};
let { status }: { status: Status } = $props();
</script>

<Badge variant={LOOK[status]}>{status === "wont_fix" ? "won't fix" : words(status)}</Badge>
