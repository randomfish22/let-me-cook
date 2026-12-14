/** @type {import('next').NextConfig} */
export default {
  transpilePackages: ["@letmecook/core", "@letmecook/contract", "@letmecook/importer"],
  // Source files use NodeNext-style ".js" import specifiers that point at ".ts" files.
  webpack(config) {
    config.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"] };
    return config;
  },
  serverExternalPackages: ["postgres"],
};
