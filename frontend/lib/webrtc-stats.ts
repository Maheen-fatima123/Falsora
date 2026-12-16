/**
 * Local WebRTC leg for module 6.14 network stats.
 * The camera track is sent over a real RTCPeerConnection so bitrate and
 * packet loss come from getStats(), not from invented numbers.
 */

function waitUntilConnected(pc: RTCPeerConnection, timeoutMs = 8000): Promise<void> {
  if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("WebRTC connection timed out"));
    }, timeoutMs);
    const onChange = () => {
      const state = pc.iceConnectionState;
      if (state === "connected" || state === "completed") {
        cleanup();
        resolve();
      } else if (state === "failed" || state === "closed") {
        cleanup();
        reject(new Error("WebRTC connection failed"));
      }
    };
    const cleanup = () => {
      window.clearTimeout(timer);
      pc.removeEventListener("iceconnectionstatechange", onChange);
    };
    pc.addEventListener("iceconnectionstatechange", onChange);
  });
}

export type VideoLoopback = {
  /** Sender connection. Pass this to readNetwork / useStreamQuality. */
  sender: RTCPeerConnection;
  stop: () => void;
};

/** Send `stream` to a peer in this browser and return the sender connection. */
export async function startVideoLoopback(stream: MediaStream): Promise<VideoLoopback> {
  // Host candidates only. This stays a real RTCPeerConnection; it does not wait on STUN.
  const config: RTCConfiguration = { iceServers: [] };
  const sender = new RTCPeerConnection(config);
  const receiver = new RTCPeerConnection(config);
  let stopped = false;
  let sink: HTMLVideoElement | null = null;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    sender.onicecandidate = null;
    receiver.onicecandidate = null;
    if (sink) {
      sink.pause();
      sink.srcObject = null;
      sink = null;
    }
    sender.close();
    receiver.close();
  };

  sender.onicecandidate = (event) => {
    if (event.candidate && receiver.signalingState !== "closed") {
      void receiver.addIceCandidate(event.candidate).catch(() => {});
    }
  };
  receiver.onicecandidate = (event) => {
    if (event.candidate && sender.signalingState !== "closed") {
      void sender.addIceCandidate(event.candidate).catch(() => {});
    }
  };
  // Play the remote track. Otherwise the sender pauses and outbound bitrate stays 0.
  receiver.ontrack = (event) => {
    const remote = event.streams[0];
    if (!remote || sink) return;
    sink = document.createElement("video");
    sink.muted = true;
    sink.playsInline = true;
    sink.srcObject = remote;
    void sink.play().catch(() => {});
  };

  try {
    for (const track of stream.getVideoTracks()) {
      sender.addTrack(track, stream);
    }
    const offer = await sender.createOffer();
    await sender.setLocalDescription(offer);
    await receiver.setRemoteDescription(offer);
    const answer = await receiver.createAnswer();
    await receiver.setLocalDescription(answer);
    await sender.setRemoteDescription(answer);
    await waitUntilConnected(sender);
    if (stopped) throw new Error("WebRTC connection closed");
    return { sender, stop };
  } catch (err) {
    stop();
    throw err;
  }
}
