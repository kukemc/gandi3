import {mountPlayer} from '@gandi-packager/player';
import {createGandiDriver} from '@gandi-packager/gandi-runtime';
import {buildExtensionServiceURLs} from './buildConfig';
import {createOfficialExtensionServiceIntegration} from './officialExtensionServices';
import {createPackagedLoudnessIntegration} from './loudness';

mountPlayer(createGandiDriver({
    setup(context) {
        const services = createOfficialExtensionServiceIntegration({
            vm: context.vm,
            configuredURLs: buildExtensionServiceURLs()
        });
        const loudness = createPackagedLoudnessIntegration(
            context.vm as Parameters<typeof createPackagedLoudnessIntegration>[0]
        );
        return {
            beforeLoad: services.beforeLoad?.bind(services),
            dispose() {
                try {
                    loudness.dispose?.();
                } finally {
                    services.dispose?.();
                }
            }
        };
    }
}));
