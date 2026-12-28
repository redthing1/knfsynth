function passTable(api, receive, source) {
  const { buffer, count, length, mode, first = 0, last = 0 } = source
  const ptr = api.reserve(Math.ceil(buffer.byteLength / 8))
  new Uint8Array(api.memory.buffer, ptr, buffer.byteLength).set(new Uint8Array(buffer))
  if (!receive(ptr, count, length, mode, first, last)) throw Error('Invalid wavetable')
}

function packer(module) {
  const api = new WebAssembly.Instance(module).exports
  api._initialize()

  return (source) => {
    if (source) passTable(api, api.start_table, source)
    const result = api.pack_table()
    if (!result) throw Error('Could not prepare wavetable')
    const at = api.table_packet()
    const data = new Uint8Array(api.memory.buffer, at, api.table_packet_size()).slice()
    return { data, final: result === 2 }
  }
}

function install(worker) {
  let pack
  worker.onmessage = ({ data }) => {
    if (data?.module) {
      pack = packer(data.module)
      return
    }
    const packet = pack(data)
    worker.postMessage(packet, [packet.data.buffer])
  }
}

export { install, packer, passTable }
