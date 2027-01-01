// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

interface FrameRequest {
    dimensions?: number[];
    mirror?: boolean;
    format?: string;
    cacheTimeout?: number;
}

interface Session {
    stream: MediaStream | null;
    video: HTMLVideoElement | null;
    promise: Promise<boolean>;
}

interface Workspace {
    canvas: HTMLCanvasElement;
    context: CanvasRenderingContext2D;
    updated: number;
    image: ImageData | null;
}

const stopStream = (stream: MediaStream | null): void => {
    stream?.getTracks().forEach(track => track.stop());
};

/** Browser camera used by the video sensing extension. Nothing is requested until the project enables it. */
export class BrowserVideoProvider {
    private session: Session | null = null;
    private workspaces = new Map<string, Workspace>();
    private disposed = false;

    constructor(
        private readonly onError: (error: unknown) => void = error => console.warn('Cannot open camera:', error),
        private readonly onEnded: () => void = () => undefined,
        private readonly onEnable: () => void = () => undefined
    ) {}

    get active(): boolean {
        return this.session !== null;
    }

    get videoReady(): boolean {
        const session = this.session;
        const video = session?.video;
        return Boolean(session?.stream && video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0);
    }

    enableVideo(): Promise<boolean> {
        if (this.disposed) return Promise.resolve(false);
        if (this.session) return this.session.promise;
        const devices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
        if (!devices || typeof devices.getUserMedia !== 'function' || typeof document === 'undefined') {
            this.onError(new Error('Camera access is not supported in this environment'));
            return Promise.resolve(false);
        }

        // Call getUserMedia before any await so the request starts during the user's action.
        let request: Promise<MediaStream>;
        try {
            request = devices.getUserMedia({
                audio: false,
                video: {width: {ideal: 640}, height: {ideal: 480}, facingMode: 'user'}
            });
        } catch (error) {
            this.onError(error);
            return Promise.resolve(false);
        }

        const session: Session = {stream: null, video: null, promise: Promise.resolve(false)};
        this.session = session;
        session.promise = Promise.resolve(request).then(stream => {
            if (this.session !== session || this.disposed) {
                // Permission was granted after the video was turned off or the project was unloaded.
                stopStream(stream);
                return false;
            }
            session.stream = stream;
            try {
                const video = document.createElement('video');
                video.muted = true;
                video.playsInline = true;
                video.autoplay = true;
                video.srcObject = stream;
                session.video = video;
                for (const track of stream.getVideoTracks()) {
                    track.addEventListener('ended', () => {
                        if (this.session === session) {
                            this.disableVideo();
                            this.onEnded();
                        }
                    });
                }
                const playing = video.play();
                if (playing) {
                    playing.catch((error: unknown) => {
                        if (this.session === session) {
                            this.disableVideo();
                            this.onEnded();
                            this.onError(error);
                        }
                    });
                }
                this.onEnable();
                return true;
            } catch (error) {
                this.disableVideo();
                this.onError(error);
                return false;
            }
        }, (error: unknown) => {
            if (this.session === session) {
                this.disableVideo();
                this.onError(error);
            }
            return false;
        });
        return session.promise;
    }

    disableVideo(): void {
        const session = this.session;
        this.session = null;
        if (session) {
            stopStream(session.stream);
            if (session.video) {
                session.video.pause();
                session.video.srcObject = null;
            }
            session.stream = null;
            session.video = null;
        }
        // Drop the last camera frames along with the stream.
        for (const workspace of this.workspaces.values()) {
            workspace.canvas.width = 0;
            workspace.canvas.height = 0;
        }
        this.workspaces.clear();
    }

    getFrame({
        dimensions = [480, 360],
        mirror = true,
        format = 'image-data',
        cacheTimeout = 16
    }: FrameRequest = {}): ImageData | HTMLCanvasElement | null {
        if (!this.videoReady) return null;
        if (format !== 'image-data' && format !== 'canvas') return null;
        const [width, height] = dimensions;
        if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null;

        const key = `${width}x${height}:${mirror ? 1 : 0}`;
        let workspace = this.workspaces.get(key);
        if (!workspace) {
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext('2d', {willReadFrequently: true});
            if (!context) return null;
            // Other extensions may ask for many different sizes; keep the cache bounded.
            if (this.workspaces.size >= 8) {
                const first = this.workspaces.keys().next().value;
                if (first !== undefined) {
                    const old = this.workspaces.get(first);
                    if (old) {
                        old.canvas.width = 0;
                        old.canvas.height = 0;
                    }
                    this.workspaces.delete(first);
                }
            }
            workspace = {canvas, context, updated: -Infinity, image: null};
            this.workspaces.set(key, workspace);
        }

        const now = Date.now();
        const timeout = typeof cacheTimeout === 'number' ? cacheTimeout : 16;
        if (now < workspace.updated || now - workspace.updated >= timeout) {
            const video = this.session!.video!;
            const {context} = workspace;
            context.setTransform(1, 0, 0, 1, 0, 0);
            context.clearRect(0, 0, width, height);
            context.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? width : 0, 0);
            context.drawImage(video, 0, 0, video.videoWidth, video.videoHeight, 0, 0, width, height);
            context.setTransform(1, 0, 0, 1, 0, 0);
            workspace.updated = now;
            workspace.image = null;
        }
        if (format === 'canvas') return workspace.canvas;
        if (!workspace.image) workspace.image = workspace.context.getImageData(0, 0, width, height);
        return workspace.image;
    }

    dispose(): void {
        this.disableVideo();
        this.disposed = true;
    }
}

export interface VideoInstallation {
    provider: BrowserVideoProvider;
    /** Stop the camera when the user stops the project; the next green flag restores it. */
    suspend: () => void;
    dispose: () => void;
}

export const installVideoProvider = (
    vm: Any,
    onError?: (error: unknown) => void
): VideoInstallation => {
    const runtime = vm.runtime;
    const device = runtime.ioDevices.video;
    let suspended = false;
    let pageHidden = false;
    // Only a successfully opened camera supersedes any earlier suspension.
    const provider: BrowserVideoProvider = new BrowserVideoProvider(onError, () => device.disableVideo(), () => {
        suspended = false;
        pageHidden = false;
    });
    vm.setVideoProvider(provider);

    const restoreVideo = (): void => {
        const extension = runtime.extensionInstances?.videoSensing;
        if (extension && typeof extension.updateVideoDisplay === 'function') {
            extension.updateVideoDisplay();
        }
    };
    const releaseCamera = (): void => {
        if (provider.active || device._renderPreviewFrame) device.disableVideo();
    };
    const restore = (): void => {
        if (!suspended && !pageHidden) return;
        suspended = false;
        pageHidden = false;
        restoreVideo();
    };
    const suspend = (): void => {
        if (provider.active || pageHidden) suspended = true;
        pageHidden = false;
        releaseCamera();
    };
    const reset = (): void => {
        suspended = false;
        pageHidden = false;
    };
    const pageHide = (): void => {
        if (provider.active) {
            suspended = false;
            pageHidden = true;
        }
        releaseCamera();
    };
    const pageShow = (event: PageTransitionEvent): void => {
        if (!event.persisted) return;
        const restorePageCamera = pageHidden && !suspended;
        pageHidden = false;
        if (restorePageCamera) restoreVideo();
    };

    runtime.on('PROJECT_START', restore);
    runtime.on('RUNTIME_DISPOSED', reset);
    if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', pageHide);
        window.addEventListener('pageshow', pageShow);
    }

    return {
        provider,
        suspend,
        dispose: () => {
            runtime.removeListener('PROJECT_START', restore);
            runtime.removeListener('RUNTIME_DISPOSED', reset);
            if (typeof window !== 'undefined') {
                window.removeEventListener('pagehide', pageHide);
                window.removeEventListener('pageshow', pageShow);
            }
            reset();
            device.release();
            provider.dispose();
        }
    };
};
