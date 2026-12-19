#import <Foundation/Foundation.h>
#include <unistd.h>

// The artifact build ships with Firefox defaults compiled into the engine.
// Set Material's registry and profile before Gecko looks for a Firefox install.
int main(int argc, char **argv) {
    @autoreleasepool {
        NSBundle *bundle = NSBundle.mainBundle;
        NSString *engine = [bundle.executablePath.stringByDeletingLastPathComponent
            stringByAppendingPathComponent:@"firefox"];
        NSString *config = [bundle pathForResource:@"Material" ofType:@"ini"];
        if (!config) {
            NSLog(@"Missing Material.ini");
            return 1;
        }
        unsetenv("XRE_PROFILE_PATH");
        unsetenv("XRE_PROFILE_LOCAL_PATH");
        unsetenv("XRE_PROFILE_NAME");
        unsetenv("XUL_APP_FILE");
        setenv("MOZ_APP_REMOTINGNAME", "material-browser", 1);

        // Respect explicit profile selection by automation and the profile manager.
        BOOL explicitProfile = NO;
        for (int i = 1; i < argc; ++i) {
            const char *arg = argv[i];
            if (*arg++ != '-') continue;
            if (*arg == '-') ++arg;
            if (!strcasecmp(arg, "profile") || !strcasecmp(arg, "p") ||
                !strcasecmp(arg, "profilemanager") || !strcasecmp(arg, "createprofile")) {
                explicitProfile = YES;
            }
        }

        char **args = calloc(argc + 5, sizeof(char *));
        if (!args) return 1;
        int n = 0;
        args[n++] = (char *)engine.fileSystemRepresentation;
        args[n++] = "--override";
        args[n++] = (char *)config.fileSystemRepresentation;
        NSString *profile = nil;
        if (!explicitProfile) {
            profile = [NSHomeDirectory() stringByAppendingPathComponent:
                       @"Library/Application Support/Material Nightly/Profile"];
            NSError *error = nil;
            if (![NSFileManager.defaultManager createDirectoryAtPath:profile
                    withIntermediateDirectories:YES
                    attributes:@{NSFilePosixPermissions: @0700} error:&error]) {
                NSLog(@"Cannot create the Material profile: %@", error);
                return 1;
            }
            args[n++] = "-profile";
            args[n++] = (char *)profile.fileSystemRepresentation;
        }
        for (int i = 1; i < argc; ++i) args[n++] = argv[i];
        execv(args[0], args);
        perror("Material launch failed");
        return 1;
    }
}
