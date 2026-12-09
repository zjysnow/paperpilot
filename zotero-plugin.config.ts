import { defineConfig } from "zotero-plugin-scaffold";
import pkg from "./package.json";

const workflowTestsEnabled = process.env.PAPERPILOT_WORKFLOW_TESTS === "1";

export default defineConfig({
  source: ["src", "addon"],
  dist: ".scaffold/build",
  name: pkg.config.addonName,
  id: pkg.config.addonID,
  namespace: pkg.config.addonRef,
  updateURL: `https://github.com/{{owner}}/{{repo}}/releases/download/release/${
    pkg.version.includes("-") ? "update-beta.json" : "update.json"
  }`,
  xpiDownloadLink:
    "https://github.com/{{owner}}/{{repo}}/releases/download/v{{version}}/{{xpiName}}.xpi",

  build: {
    assets: ["addon/**/*.*"],
    define: {
      ...pkg.config,
      author: pkg.author,
      description: pkg.description,
      homepage: pkg.homepage,
      buildVersion: pkg.version,
      buildTime: "{{buildTime}}",
    },
    fluent: {
      prefixFluentMessages: false,
    },
    prefs: {
      prefix: pkg.config.prefsPrefix,
    },
    esbuildOptions: [
      {
        entryPoints: ["src/index.ts"],
        define: {
          __env__: `"${process.env.NODE_ENV}"`,
        },
        bundle: true,
        target: "firefox115",
        loader: { ".md": "text" },
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}.js`,
      },
    ],
  },

  test: {
    entries: workflowTestsEnabled ? "test-workflows" : "test",
    ...(workflowTestsEnabled
      ? {
          abortOnFail: true,
          mocha: { timeout: 30000 },
          watch: false,
        }
      : {}),
    waitForPlugin: `() => Zotero.${pkg.config.addonInstance}.data.initialized`,
  },

  release: {
    bumpp: {
      commit:
        "chore(publish): release v%s\n\nCo-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>",
    },
  },

  ...(workflowTestsEnabled ? { server: { startArgs: ["-no-remote"] } } : {}),

  // If you need to see a more detailed log, uncomment the following line:
  // logLevel: "trace",
});
