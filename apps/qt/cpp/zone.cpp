#include "zone.h"

#include <QDateTime>
#include <QTimeZone>

#include <limits>

double zone_minutes(rust::Str zone)
{
    const QTimeZone there(QByteArray(zone.data(), qsizetype(zone.size())));
    return there.isValid() ? there.offsetFromUtc(QDateTime::currentDateTimeUtc()) / 60.0 : std::numeric_limits<double>::quiet_NaN();
}
