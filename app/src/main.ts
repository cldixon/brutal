import { mount } from "svelte";
import App from "./App.svelte";
import "./theme.svelte";
import "@brutal-ai/design/tokens.css";
import "@brutal-ai/design/fonts.css";
import "@brutal-ai/design/wordmark.css";
import "./app.css";

mount(App, { target: document.getElementById("app") as HTMLElement });
