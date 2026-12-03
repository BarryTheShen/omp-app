# The iPhone app's widget and its Apple Watch app (#112 glance), added to the Xcode project Capacitor keeps
# (apps/ios/ios/App/App.xcodeproj) on the macOS runner before it builds (ios.yml, release.yml): Capacitor's project stays
# as Capacitor makes it, and these targets are described here, where they can be read. Needs the xcodeproj gem. Run
# once per checkout; a second run changes nothing.
#
#   OmpWidget  the Home and Lock Screen widget, an app extension embedded in the app's PlugIns (iOS 17)
#   OmpWatch   the watch app, a single-target watchOS app embedded in the app's Watch folder (watchOS 10)
#   App        gets WatchRelay.swift, the shared code, the App Group, and depends on both
#
# The shared code is GlanceKit's sources (apps/native/modules/glance/ios/GlanceKit), compiled into each target that needs them; that
# package's own tests run with `swift test` on the runner.
require 'xcodeproj'

ios = File.expand_path('..', __dir__)
project = Xcodeproj::Project.open(File.join(ios, 'ios/App/App.xcodeproj'))
if project.targets.any? { |target| target.name == 'OmpWidget' }
  puts 'glance targets: already there'
  exit 0
end

app = project.targets.find { |target| target.name == 'App' } or abort 'no App target'
kit_group = project.main_group.new_group('GlanceKit', '../../../native/modules/glance/ios/GlanceKit/Sources/GlanceKit')
kit = %w[Glance ServerClient Relay GlanceStore GlanceViews WatchViews Demo].to_h do |name|
  [name, kit_group.new_reference("#{name}.swift")]
end

def configure(target, settings)
  target.build_configurations.each do |config|
    config.build_settings.merge!(settings)
  end
end

# The app: the relay for the watch, the shared code it uses, its App Group.
app_group = project.main_group.children.find { |child| child.display_name == 'App' } or abort 'no App group'
app.add_file_references([app_group.new_reference('WatchRelay.swift')] + kit.values_at('Glance', 'ServerClient', 'Relay', 'GlanceStore'))
app_group.new_reference('App.entitlements')
configure(app, 'CODE_SIGN_ENTITLEMENTS' => 'App/App.entitlements')

common = {
  'SWIFT_VERSION' => '5.0',
  'MARKETING_VERSION' => '1.0',
  'CURRENT_PROJECT_VERSION' => '1',
  'GENERATE_INFOPLIST_FILE' => 'YES',
  'INFOPLIST_KEY_CFBundleDisplayName' => 'omp',
  'SKIP_INSTALL' => 'YES',
  'CODE_SIGN_STYLE' => 'Automatic',
}

# The widget.
widget = project.new_target(:app_extension, 'OmpWidget', :ios, '17.0', nil, :swift)
widget_group = project.main_group.new_group('OmpWidget', 'OmpWidget')
widget.add_file_references([widget_group.new_reference('OmpWidget.swift')] + kit.values_at('Glance', 'GlanceViews', 'GlanceStore', 'Demo'))
widget_group.new_reference('Info.plist')
widget_group.new_reference('OmpWidget.entitlements')
configure(widget, common.merge(
  'PRODUCT_BUNDLE_IDENTIFIER' => 'app.ompapp.client.widget',
  'PRODUCT_NAME' => '$(TARGET_NAME)',
  'INFOPLIST_FILE' => 'OmpWidget/Info.plist',
  'CODE_SIGN_ENTITLEMENTS' => 'OmpWidget/OmpWidget.entitlements',
  'TARGETED_DEVICE_FAMILY' => '1,2',
  'LD_RUNPATH_SEARCH_PATHS' => ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks'],
))

# The watch app.
watch = project.new_target(:application, 'OmpWatch', :watchos, '10.0', nil, :swift)
watch_group = project.main_group.new_group('OmpWatch', 'OmpWatch')
watch.add_file_references([watch_group.new_reference('OmpWatchApp.swift')] + kit.values_at('Glance', 'ServerClient', 'Relay', 'GlanceViews', 'WatchViews', 'Demo'))
configure(watch, common.merge(
  'PRODUCT_BUNDLE_IDENTIFIER' => 'app.ompapp.client.watchkitapp',
  'PRODUCT_NAME' => 'OmpWatch',
  'SDKROOT' => 'watchos',
  'TARGETED_DEVICE_FAMILY' => '4',
  'INFOPLIST_KEY_WKApplication' => 'YES',
  'INFOPLIST_KEY_WKCompanionAppBundleIdentifier' => 'app.ompapp.client',
  'LD_RUNPATH_SEARCH_PATHS' => ['$(inherited)', '@executable_path/Frameworks'],
))

# Both built with the app and copied into it: the widget into PlugIns, the watch app into Watch.
app.add_dependency(widget)
app.add_dependency(watch)
plugins = app.new_copy_files_build_phase('Embed Foundation Extensions')
plugins.symbol_dst_subfolder_spec = :plug_ins
plugins.add_file_reference(widget.product_reference).settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
watch_content = app.new_copy_files_build_phase('Embed Watch Content')
watch_content.symbol_dst_subfolder_spec = :products_directory
watch_content.dst_path = '$(CONTENTS_FOLDER_PATH)/Watch'
watch_content.add_file_reference(watch.product_reference).settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }

project.save
puts "glance targets: added #{widget.name} and #{watch.name} to #{app.name}"
