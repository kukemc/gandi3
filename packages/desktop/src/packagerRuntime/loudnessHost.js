(() => {
    const channel = 'gandi3-packaged-loudness';
    let current = null;
    let pending = false;
    let failed = false;
    let closed = false;
    const observed = new WeakSet();

    const release = (session, notify = false) => {
        if (!session || session.stopped) return;
        session.stopped = true;
        if (session.timer !== undefined) clearInterval(session.timer);
        if (session.stream) session.stream.getTracks().forEach(track => track.stop());
        session.stream = null;
        if (session.context) {
            const context = session.context;
            session.context = null;
            void context.close().catch(() => {});
        }
        if (current === session) current = null;
        if (notify) session.source.postMessage({channel, action: 'level', id: session.id, value: -1}, '*');
    };

    const active = session => !closed && current === session && !session.stopped &&
        session.frame.isConnected && session.frame.contentWindow === session.source;

    const fail = session => {
        failed = true;
        release(session, true);
    };

    const resume = () => {
        const session = current;
        if (session && active(session) && !session.paused && session.context && session.context.state === 'suspended') {
            void session.context.resume().catch(() => {});
        }
    };

    const acquire = () => {
        const session = current;
        if (!session || pending || closed) return;
        if (!active(session)) {
            release(session);
            return;
        }
        pending = true;
        let request;
        try {
            request = navigator.mediaDevices.getUserMedia({audio: true});
        } catch (error) {
            request = Promise.reject(error);
        }
        Promise.resolve(request).then(stream => {
            pending = false;
            if (!active(session)) {
                stream.getTracks().forEach(track => track.stop());
                release(session);
                acquire();
                return;
            }
            session.stream = stream;
            try {
                const Context = window.AudioContext || window.webkitAudioContext;
                const context = new Context();
                session.context = context;
                const analyser = context.createAnalyser();
                context.createMediaStreamSource(stream).connect(analyser);
                const samples = new Float32Array(analyser.fftSize);
                let peak = 0;
                session.timer = setInterval(() => {
                    if (!active(session)) {
                        release(session);
                        return;
                    }
                    if (!stream.active) {
                        fail(session);
                        return;
                    }
                    if (session.paused || context.state !== 'running') return;
                    analyser.getFloatTimeDomainData(samples);
                    let sum = 0;
                    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
                    peak = Math.max(Math.sqrt(sum / samples.length), peak * 0.6);
                    const value = Math.min(100, Math.round(Math.sqrt(peak * 1.63) * 100));
                    session.source.postMessage({channel, action: 'level', id: session.id, value}, '*');
                }, 33);
                if (!session.paused) void context.resume().catch(() => {});
                else void context.suspend().catch(() => {});
                stream.getAudioTracks().forEach(track => track.addEventListener('ended', () => {
                    if (current === session) fail(session);
                }));
            } catch (error) {
                fail(session);
            }
        }, () => {
            pending = false;
            release(session, current === session);
            // Match the editor: a denied or unavailable microphone is not requested repeatedly.
            failed = true;
            release(current, true);
        });
    };

    window.addEventListener('message', event => {
        const data = event.data;
        if (closed || !data || data.channel !== channel || typeof data.id !== 'string') return;
        const frame = document.querySelector('iframe.host-game');
        if (!frame || !event.source || event.source !== frame.contentWindow) return;

        if (data.action === 'start') {
            if (current && current.id === data.id && current.source === event.source) return;
            if (failed) {
                event.source.postMessage({channel, action: 'level', id: data.id, value: -1}, '*');
                return;
            }
            release(current);
            current = {id: data.id, frame, source: event.source, paused: data.paused === true, stopped: false};
            if (!observed.has(frame)) {
                observed.add(frame);
                const observer = new MutationObserver(() => {
                    if (!frame.isConnected) {
                        if (current && current.frame === frame) release(current);
                        observer.disconnect();
                    }
                });
                observer.observe(document.documentElement, {childList: true, subtree: true});
            }
            acquire();
            return;
        }

        if (!current || current.id !== data.id || current.source !== event.source) return;
        if (data.action === 'stop') {
            release(current);
        } else if (data.action === 'pause' || data.action === 'resume') {
            current.paused = data.action === 'pause';
            if (current.context) {
                if (current.paused) void current.context.suspend().catch(() => {});
                else resume();
            }
        }
    });

    for (const type of ['pointerdown', 'keydown', 'touchend']) {
        window.addEventListener(type, resume, true);
    }
    window.addEventListener('pagehide', () => {
        closed = true;
        release(current);
    });
})();
