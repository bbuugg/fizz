# @fizz/create-plugin

Create an independent Fizz plugin with Node.js 24 and npm. No Fizz checkout required.

```sh
npm create @fizz/plugin@latest my-plugin
cd my-plugin
npm install
npm run typecheck
npm run build
```

The CLI creates a new directory and refuses to overwrite an existing one. Edit `src/client/index.tsx` and `src/server/index.ts`. Install the entire project folder in Fizz, not just the generated `client.js`. See [@fizz/plugin-sdk](https://www.npmjs.com/package/@fizz/plugin-sdk) for configuration and types.
