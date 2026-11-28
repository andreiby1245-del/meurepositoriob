import protobuf from 'protobufjs';

const CODEC_PATCHED = Symbol.for('bmax.sound-sticker-codec.v1');

const AUDIO_STICKER_FIELD = 134;
const AUDIO_STICKER_TAG = (AUDIO_STICKER_FIELD << 3) | 2; // 1074
const STICKER_AUDIO_FIELD = 26;
const STICKER_AUDIO_TAG = (STICKER_AUDIO_FIELD << 3) | 2; // 210

function scanForLengthDelimitedField(bytes, targetField, decoder) {
  const scan = protobuf.Reader.create(bytes);
  let found = null;
  while (scan.pos < scan.len) {
    const tag = scan.uint32();
    const fieldNo = tag >>> 3;
    const wireType = tag & 7;
    if (fieldNo === targetField && wireType === 2) {
      found = decoder(scan, scan.uint32());
    } else {
      scan.skipType(wireType);
    }
  }
  return found;
}

export function installSoundStickerCodec(proto) {
  if (!proto?.Message || !proto?.Message?.StickerMessage) return false;
  const Message = proto.Message;
  const StickerMessage = proto.Message.StickerMessage;
  const FutureProofMessage = proto.Message.FutureProofMessage;
  const AudioMessage = proto.Message.AudioMessage;

  if (!FutureProofMessage || !AudioMessage) return false;
  if (Message[CODEC_PATCHED]) return true;

  if (!Object.prototype.hasOwnProperty.call(Message.prototype, 'audioStickerMessage')) {
    Message.prototype.audioStickerMessage = null;
    try {
      let oneOf;
      Object.defineProperty(Message.prototype, '_audioStickerMessage', {
        configurable: true,
        get: protobuf.util.oneOfGetter((oneOf = ['audioStickerMessage'])),
        set: protobuf.util.oneOfSetter(oneOf),
      });
    } catch {}
  }

  if (!Object.prototype.hasOwnProperty.call(StickerMessage.prototype, 'audioMessage')) {
    StickerMessage.prototype.audioMessage = null;
    try {
      let oneOf;
      Object.defineProperty(StickerMessage.prototype, '_audioMessage', {
        configurable: true,
        get: protobuf.util.oneOfGetter((oneOf = ['audioMessage'])),
        set: protobuf.util.oneOfSetter(oneOf),
      });
    } catch {}
  }

  const origMsgCreate = Message.create;
  Message.create = function createWithSoundSticker(properties) {
    const msg = origMsgCreate.call(this, properties);
    if (properties && properties.audioStickerMessage != null) {
      msg.audioStickerMessage = FutureProofMessage.create(properties.audioStickerMessage);
    }
    return msg;
  };

  const origMsgEncode = Message.encode;
  Message.encode = function encodeWithSoundSticker(m, w) {
    const writer = origMsgEncode.call(this, m, w);
    if (m && m.audioStickerMessage != null && Object.prototype.hasOwnProperty.call(m, 'audioStickerMessage')) {
      FutureProofMessage.encode(m.audioStickerMessage, writer.uint32(AUDIO_STICKER_TAG).fork()).ldelim();
    }
    return writer;
  };

  const origMsgDecode = Message.decode;
  Message.decode = function decodeWithSoundSticker(r, l) {
    const reader = r instanceof protobuf.Reader ? r : protobuf.Reader.create(r);
    const start = reader.pos;
    const end = l === undefined ? reader.len : start + l;
    const slice = reader.buf.subarray(start, end);
    const msg = origMsgDecode.call(this, reader, l);
    const found = scanForLengthDelimitedField(slice, AUDIO_STICKER_FIELD, (sc, len) => FutureProofMessage.decode(sc, len));
    if (found) msg.audioStickerMessage = found;
    return msg;
  };

  const origMsgFromObject = Message.fromObject;
  Message.fromObject = function fromObjectWithSoundSticker(d) {
    const msg = origMsgFromObject.call(this, d);
    if (d && d.audioStickerMessage != null) {
      msg.audioStickerMessage = FutureProofMessage.fromObject(d.audioStickerMessage);
    }
    return msg;
  };

  const origMsgToObject = Message.toObject;
  Message.toObject = function toObjectWithSoundSticker(m, o) {
    const obj = origMsgToObject.call(this, m, o);
    if (m && m.audioStickerMessage != null && Object.prototype.hasOwnProperty.call(m, 'audioStickerMessage')) {
      obj.audioStickerMessage = FutureProofMessage.toObject(m.audioStickerMessage, o);
      if (o && o.oneofs) obj._audioStickerMessage = 'audioStickerMessage';
    }
    return obj;
  };

  const origStickerCreate = StickerMessage.create;
  StickerMessage.create = function createStickerWithAudio(properties) {
    const msg = origStickerCreate.call(this, properties);
    if (properties && properties.audioMessage != null) {
      msg.audioMessage = AudioMessage.create(properties.audioMessage);
    }
    return msg;
  };

  const origStickerEncode = StickerMessage.encode;
  StickerMessage.encode = function encodeStickerWithAudio(m, w) {
    const writer = origStickerEncode.call(this, m, w);
    if (m && m.audioMessage != null && Object.prototype.hasOwnProperty.call(m, 'audioMessage')) {
      AudioMessage.encode(m.audioMessage, writer.uint32(STICKER_AUDIO_TAG).fork()).ldelim();
    }
    return writer;
  };

  const origStickerDecode = StickerMessage.decode;
  StickerMessage.decode = function decodeStickerWithAudio(r, l) {
    const reader = r instanceof protobuf.Reader ? r : protobuf.Reader.create(r);
    const start = reader.pos;
    const end = l === undefined ? reader.len : start + l;
    const slice = reader.buf.subarray(start, end);
    const msg = origStickerDecode.call(this, reader, l);
    const found = scanForLengthDelimitedField(slice, STICKER_AUDIO_FIELD, (sc, len) => AudioMessage.decode(sc, len));
    if (found) msg.audioMessage = found;
    return msg;
  };

  const origStickerFromObject = StickerMessage.fromObject;
  StickerMessage.fromObject = function fromObjectStickerWithAudio(d) {
    const msg = origStickerFromObject.call(this, d);
    if (d && d.audioMessage != null) {
      msg.audioMessage = AudioMessage.fromObject(d.audioMessage);
    }
    return msg;
  };

  const origStickerToObject = StickerMessage.toObject;
  StickerMessage.toObject = function toObjectStickerWithAudio(m, o) {
    const obj = origStickerToObject.call(this, m, o);
    if (m && m.audioMessage != null && Object.prototype.hasOwnProperty.call(m, 'audioMessage')) {
      obj.audioMessage = AudioMessage.toObject(m.audioMessage, o);
      if (o && o.oneofs) obj._audioMessage = 'audioMessage';
    }
    return obj;
  };

  Message[CODEC_PATCHED] = true;
  return true;
}

export function buildSoundStickerEnvelope({
  proto,
  generateWAMessageFromContent,
  jid,
  stickerMessage,
  audioMessage,
  quoted,
  userJid,
}) {
  installSoundStickerCodec(proto);

  const clonedSticker = proto.Message.StickerMessage.create({
    ...stickerMessage,
    isAnimated: true,
    audioMessage: proto.Message.AudioMessage.create(audioMessage),
  });

  const baseMsg = generateWAMessageFromContent(
    jid,
    { stickerMessage: clonedSticker },
    { quoted, userJid }
  );

  const finalSticker = proto.Message.StickerMessage.create({
    ...baseMsg.message.stickerMessage,
    isAnimated: true,
    audioMessage: proto.Message.AudioMessage.create(audioMessage),
  });

  baseMsg.message = proto.Message.create({
    audioStickerMessage: {
      message: {
        stickerMessage: finalSticker,
      },
    },
  });

  return baseMsg;
}
