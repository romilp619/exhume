import { ipModule } from "./ip.js";

// The 20 named exports of ip@2.0.1. Each is the same function object as the property of the
// module object, so `toBuffer === default.toBuffer`.
export const toBuffer = ipModule.toBuffer;
export const toString = ipModule.toString;
export const isV4Format = ipModule.isV4Format;
export const isV6Format = ipModule.isV6Format;
export const fromPrefixLen = ipModule.fromPrefixLen;
export const mask = ipModule.mask;
export const cidr = ipModule.cidr;
export const subnet = ipModule.subnet;
export const cidrSubnet = ipModule.cidrSubnet;
export const not = ipModule.not;
export const or = ipModule.or;
export const isEqual = ipModule.isEqual;
export const isPrivate = ipModule.isPrivate;
export const isPublic = ipModule.isPublic;
export const isLoopback = ipModule.isLoopback;
export const loopback = ipModule.loopback;
export const address = ipModule.address;
export const toLong = ipModule.toLong;
export const fromLong = ipModule.fromLong;
export const normalizeToLong = ipModule.normalizeToLong;
