import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // On this Mac the native file-event watcher (FSEvents) hung the dev server at start-up.
    // Polling every 300 ms is slightly more CPU but always works. Override with
    // VITE_NATIVE_WATCH=1 if native watching works on your machine.
    watch: process.env.VITE_NATIVE_WATCH ? {} : { usePolling: true, interval: 300 },
  },
});
