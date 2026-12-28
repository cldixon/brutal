import { docs, markdown } from "../docs";

export const GET = () => markdown(docs.find((d) => d.slug === "index")?.markdown ?? "");
