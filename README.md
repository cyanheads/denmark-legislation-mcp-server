<div align="center">
  <h1>@cyanheads/denmark-legislation-mcp-server</h1>
  <p><b>Search Danish legislation, read provisions, and trace amendments in Retsinformation via MCP. STDIO or Streamable HTTP.</b></p>
</div>

<div align="center">

[![npm version](https://img.shields.io/npm/v/@cyanheads/denmark-legislation-mcp-server)](https://www.npmjs.com/package/@cyanheads/denmark-legislation-mcp-server)

</div>

## Install

Run the server over STDIO with Node.js 24 or later.

```sh
npx -y @cyanheads/denmark-legislation-mcp-server
```

For Streamable HTTP, set `MCP_TRANSPORT_TYPE=http`. The default endpoint is `http://127.0.0.1:3010/mcp`.

## License

[Apache-2.0](LICENSE)
