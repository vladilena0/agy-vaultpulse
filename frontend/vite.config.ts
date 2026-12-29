import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const isSingleFile = process.env.SINGLE_FILE === "1";

/** MCP App 隔离 iframe 默认 CSP 拦截外链字体表，单文件打包时剥离外链改用宿主与本地字体回退 */
function stripExternalLinksForMcpApp(): Plugin {
  return {
    name: "strip-external-links-for-mcp-app",
    transformIndexHtml(html) {
      return html
        .replace(/<link[^>]*href="https:\/\/api\.fontshare\.com[^"]*"[^>]*\/?>\s*/g, "")
        .replace(/<link[^>]*rel="preconnect"[^>]*api\.fontshare\.com[^>]*\/?>\s*/g, "");
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    ...(isSingleFile ? [stripExternalLinksForMcpApp(), viteSingleFile()] : []),
  ],
  build: isSingleFile
    ? {
        outDir: "dist-single",
        emptyOutDir: true,
        assetsInlineLimit: 1024 * 1024,
      }
    : undefined,
  server: {
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8410",
        changeOrigin: true,
      },
    },
  },
});
