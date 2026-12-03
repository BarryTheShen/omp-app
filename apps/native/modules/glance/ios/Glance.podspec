Pod::Spec.new do |s|
  s.name           = 'Glance'
  s.version        = '1.0.0'
  s.summary        = 'The widget and Apple Watch side of the omp RN app.'
  s.description    = 'Reads what waits on the person from the paired server for the Home Screen widget and the watch.'
  s.license        = 'MIT'
  s.author         = 'omp-app'
  s.homepage       = 'https://github.com/BarryTheShen/omp-app'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: 'https://github.com/BarryTheShen/omp-app.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # The relay, and the parts of GlanceKit the app's side uses (the widget and the watch compile their own, in their
  # targets: scripts/glance-targets.rb).
  s.source_files = [
    '*.swift',
    'GlanceKit/Sources/GlanceKit/{Glance,ServerClient,Relay,GlanceStore}.swift',
  ]
  s.frameworks = 'WatchConnectivity', 'WidgetKit'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
