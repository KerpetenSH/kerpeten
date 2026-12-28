import type { OtlpField, OtlpKind, OtlpMessage, OtlpSchema, OtlpValue } from "./types/otlp.ts";

export class OtlpMessageReader {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private at = 0;

  public constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  public read(schema: OtlpSchema): OtlpMessage {
    const message: Record<string, OtlpValue> = {};

    while (this.at < this.bytes.length) {
      const tag = Number(this.varint());
      const field = schema[tag >> 3];
      const raw = this.raw(tag & 7);

      if (field !== undefined) this.put(message, field, raw);
    }

    return message;
  }

  private put(message: Record<string, OtlpValue>, [name, kind, repeated]: OtlpField, raw: Uint8Array | bigint): void {
    const value = this.value(typeof kind === "function" ? kind() : kind, raw);

    message[name] = repeated === undefined ? value : [...((message[name] as readonly OtlpValue[]) ?? []), value];
  }

  private value(kind: OtlpKind, raw: Uint8Array | bigint): OtlpValue {
    if (typeof raw === "bigint") return kind === "bool" ? raw !== 0n : Number(BigInt.asIntN(64, raw));

    if (typeof kind === "object") return new OtlpMessageReader(raw).read(kind);

    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);

    switch (kind) {
      case "text":
        return new TextDecoder().decode(raw);

      case "double":
        return view.getFloat64(0, true);

      case "fixed64":
        return Number(view.getBigUint64(0, true));

      case "signed64":
        return Number(view.getBigInt64(0, true));

      default:
        return raw;
    }
  }

  private raw(wire: number): Uint8Array | bigint {
    if (wire === 0) return this.varint();

    const size = wire === 1 ? 8 : wire === 5 ? 4 : Number(this.varint());

    this.at += size;

    if (this.at > this.view.byteLength) throw new Error("the protobuf message ends in the middle of a field");

    return this.bytes.subarray(this.at - size, this.at);
  }

  private varint(): bigint {
    let value = 0n;

    for (let shift = 0n; ; shift += 7n) {
      const byte = this.view.getUint8(this.at++);

      value |= BigInt(byte & 0x7f) << shift;

      if (byte < 0x80) return value;
    }
  }
}
