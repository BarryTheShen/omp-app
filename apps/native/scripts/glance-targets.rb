# The app's Home and Lock Screen widget and its Apple Watch app (#112 glance), added to the Xcode project Expo's
# prebuild makes (apps/native/ios/<name>.xcodeproj) before the runner builds it (native.yml): the project stays as Expo
# makes it, and these targets are described here, where they can be read. Needs the xcodeproj gem (CocoaPods brings
# it). A second run changes nothing.
#
#   OmpWidget  the widget, an app extension embedded in the app's PlugIns (iOS 17)
#   OmpWatch   the watch app, a single-target watchOS app embedded in the app's Watch folder (watchOS 10)
#   the app   depends on both; its side (the relay, the App Group) is the `glance` module (modules/glance) and
#             app.json's entitlement
#
# The shared code is GlanceKit's sources (modules/glance/ios/GlanceKit), compiled into each target that needs them;
# that package's own tests run with `swift test` on the runner.
#
#   ruby scripts/glance-targets.rb <project name>
require 'xcodeproj'

name = ARGV[0] or abort 'usage: glance-targets.rb <project name>'
native = File.expand_path('..', __dir__)
project = Xcodeproj::Project.open(File.join(native, 'ios', "#{name}.xcodeproj"))
if project.targets.any? { |target| target.name == 'OmpWidget' }
  puts 'glance targets: already there'
  exit 0
end

app = project.targets.find { |target| target.name == name } or abort "no #{name} target"
bundle_id = app.build_configurations.first.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] or abort 'no bundle id'
kit_group = project.main_group.new_group('GlanceKit', '../modules/glance/ios/GlanceKit/Sources/GlanceKit')
kit = %w[Glance ServerClient Relay GlanceStore GlanceViews WatchViews Demo].to_h do |file|
  [file, kit_group.new_reference("#{file}.swift")]
end

def configure(target, settings)
  target.build_configurations.each do |config|
    config.build_settings.merge!(settings)
  end
end

common = {
  'SWIFT_VERSION' => '5.0',
  'MARKETING_VERSION' => '1.0',
  'CURRENT_PROJECT_VERSION' => '1',
  'GENERATE_INFOPLIST_FILE' => 'YES',
  'INFOPLIST_KEY_CFBundleDisplayName' => 'Lantern',
  'SKIP_INSTALL' => 'YES',
  'CODE_SIGN_STYLE' => 'Automatic',
}

# The widget.
widget = project.new_target(:app_extension, 'OmpWidget', :ios, '17.0', nil, :swift)
widget_group = project.main_group.new_group('OmpWidget', '../glance/OmpWidget')
widget.add_file_references([widget_group.new_reference('OmpWidget.swift')] + kit.values_at('Glance', 'GlanceViews', 'GlanceStore', 'Demo'))
widget_group.new_reference('Info.plist')
widget_group.new_reference('OmpWidget.entitlements')
configure(widget, common.merge(
  'PRODUCT_BUNDLE_IDENTIFIER' => "#{bundle_id}.widget",
  'PRODUCT_NAME' => '$(TARGET_NAME)',
  'INFOPLIST_FILE' => '../glance/OmpWidget/Info.plist',
  'CODE_SIGN_ENTITLEMENTS' => '../glance/OmpWidget/OmpWidget.entitlements',
  'TARGETED_DEVICE_FAMILY' => '1,2',
  'LD_RUNPATH_SEARCH_PATHS' => ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks'],
))

# The watch app.
watch = project.new_target(:application, 'OmpWatch', :watchos, '10.0', nil, :swift)
watch_group = project.main_group.new_group('OmpWatch', '../glance/OmpWatch')
watch.add_file_references([watch_group.new_reference('OmpWatchApp.swift')] + kit.values_at('Glance', 'ServerClient', 'Relay', 'GlanceViews', 'WatchViews', 'Demo'))
configure(watch, common.merge(
  'PRODUCT_BUNDLE_IDENTIFIER' => "#{bundle_id}.watchkitapp",
  'PRODUCT_NAME' => 'OmpWatch',
  'SDKROOT' => 'watchos',
  'TARGETED_DEVICE_FAMILY' => '4',
  'INFOPLIST_KEY_WKApplication' => 'YES',
  'INFOPLIST_KEY_WKCompanionAppBundleIdentifier' => bundle_id,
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
puts "glance targets: added #{widget.name} and #{watch.name} to #{app.name} (#{bundle_id})"
