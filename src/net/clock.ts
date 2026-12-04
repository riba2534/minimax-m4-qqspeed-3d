/**
 * 服务器对时。客户端和服务器的本机时钟通常差几十毫秒到几秒，
 * 而所有车要在同一个服务器时刻出发，所以要把这个差估出来。
 *
 * 做法：请求 /health 时记下发出和收到的时刻，服务器时间落在两者之间，
 * 取中间值当作「本机时刻 ↔ 服务器时刻」的换算；往返延迟最小的那次样本最准。
 */

/** 本机时间（毫秒，Unix 时间轴），比 Date.now() 分辨率高 */
export function nowMs(): number {
  return performance.timeOrigin + performance.now();
}

const KEEP = 8;

interface Sample {
  rtt: number;
  offset: number;
}

export class ServerClock {
  private samples: Sample[] = [];

  /** 记一次样本，返回这次往返延迟 */
  add(sentAt: number, receivedAt: number, serverNow: number): number {
    const rtt = Math.max(0, receivedAt - sentAt);
    this.samples.push({ rtt, offset: serverNow - (sentAt + receivedAt) / 2 });
    if (this.samples.length > KEEP) this.samples.shift();
    return rtt;
  }

  get synced(): boolean {
    return this.samples.length > 0;
  }

  /** 服务器时间 − 本机时间（毫秒） */
  get offset(): number {
    let best: Sample | null = null;
    for (const s of this.samples) if (!best || s.rtt < best.rtt) best = s;
    return best ? best.offset : 0;
  }

  /** 估算的服务器时间（毫秒） */
  now(): number {
    return nowMs() + this.offset;
  }
}
