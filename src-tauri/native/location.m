#import <AppKit/AppKit.h>
#import <CoreLocation/CoreLocation.h>
#import <Foundation/Foundation.h>
#import <math.h>

// Every entry point and delegate callback runs on the main thread. The retained
// request owns its manager until exactly one completion (success/error/cancel).
typedef void (*FNLocationCallback)(void *, double, double, double, const char *);
@interface FNLocationRequest : NSObject <CLLocationManagerDelegate>
@property(nonatomic, strong) CLLocationManager *manager;
@property(nonatomic) void *context;
@property(nonatomic) FNLocationCallback callback;
@property(nonatomic) BOOL finished;
@property(nonatomic) BOOL requestedAuthorization;
@property(nonatomic) BOOL updating;
- (void)begin;
- (void)finishWithLocation:(CLLocation *)location error:(NSString *)error;
@end
static FNLocationRequest *activeRequest;
static NSString *const permissionHelp = @"Allow Fieldnotes in System Settings > Privacy & Security > Location Services, then try again.";

@implementation FNLocationRequest
- (void)finishWithLocation:(CLLocation *)location error:(NSString *)error {
    if (self.finished) return;
    self.finished = YES;
    [self.manager stopUpdatingLocation];
    self.manager.delegate = nil;
    FNLocationCallback callback = self.callback;
    self.callback = NULL;
    if (callback) {
        callback(self.context, location ? location.coordinate.latitude : 0,
                 location ? location.coordinate.longitude : 0,
                 location ? location.horizontalAccuracy : 0,
                 error ? error.UTF8String : NULL);
    }
    // Last operation: releasing the global may deallocate this request.
    if (activeRequest == self) activeRequest = nil;
}
- (void)handleAuthorization {
    if (self.finished) return;
    switch (self.manager.authorizationStatus) {
        case kCLAuthorizationStatusNotDetermined:
            if (!self.requestedAuthorization) {
                self.requestedAuthorization = YES;
                [self.manager requestWhenInUseAuthorization];
            }
            break;
        case kCLAuthorizationStatusRestricted:
        case kCLAuthorizationStatusDenied:
            [self finishWithLocation:nil error:permissionHelp];
            break;
        case kCLAuthorizationStatusAuthorized:
            if (!self.updating) {
                self.updating = YES;
                [self.manager startUpdatingLocation];
            }
            break;
    }
}
- (void)begin {
    self.manager = [[CLLocationManager alloc] init];
    self.manager.desiredAccuracy = kCLLocationAccuracyBest;
    self.manager.distanceFilter = kCLDistanceFilterNone;
    self.manager.delegate = self;
    __weak FNLocationRequest *weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        FNLocationRequest *request = weakSelf;
        if (request && !request.finished) {
            [request finishWithLocation:nil error:@"Location timed out. Enable Wi-Fi and Location Services in System Settings, then try again."];
        }
    });
    [self handleAuthorization];
}
- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
    (void)manager;
    [self handleAuthorization];
}
- (void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
    (void)manager;
    CLLocation *best = nil;
    for (CLLocation *location in locations) {
        if (!CLLocationCoordinate2DIsValid(location.coordinate) ||
            !isfinite(location.horizontalAccuracy) || location.horizontalAccuracy < 0 ||
            fabs(location.timestamp.timeIntervalSinceNow) > 60) continue;
        if (!best || location.horizontalAccuracy < best.horizontalAccuracy) best = location;
    }
    if (best) [self finishWithLocation:best error:nil];
}
- (void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error {
    (void)manager;
    // CoreLocation can report this transiently while it seeks a usable fix.
    if ([error.domain isEqualToString:kCLErrorDomain] && error.code == kCLErrorLocationUnknown) return;
    NSString *message = ([error.domain isEqualToString:kCLErrorDomain] && error.code == kCLErrorDenied)
        ? permissionHelp : [NSString stringWithFormat:@"Location unavailable: %@. Check Wi-Fi and Location Services in System Settings.", error.localizedDescription];
    [self finishWithLocation:nil error:message];
}
@end

void fieldnotes_request_location(void *context, FNLocationCallback callback) {
    @autoreleasepool {
        if (![NSThread isMainThread]) {
            callback(context, 0, 0, 0, "Location must be requested on the main thread.");
            return;
        }
        if (activeRequest) {
            callback(context, 0, 0, 0, "A location request is already running. Wait for it to finish.");
            return;
        }
        FNLocationRequest *request = [[FNLocationRequest alloc] init];
        request.context = context;
        request.callback = callback;
        activeRequest = request;
        [request begin];
    }
}
void fieldnotes_cancel_location(void *context) {
    @autoreleasepool {
        if (activeRequest && activeRequest.context == context) {
            [activeRequest finishWithLocation:nil error:@"Location request cancelled after timeout. Try again."];
        }
    }
}

// Runs during Tauri setup, independently of location authorization. In dev,
// this gives the unbundled executable the same Dock identity as the .app.
void fieldnotes_initialize_identity(const unsigned char *png, size_t length) {
    @autoreleasepool {
        if (![NSThread isMainThread]) return;
        [NSProcessInfo processInfo].processName = @"Fieldnotes";
        NSImage *icon = [[NSImage alloc] initWithData:[NSData dataWithBytes:png length:length]];
        if (icon) [NSApplication sharedApplication].applicationIconImage = icon;
    }
}
