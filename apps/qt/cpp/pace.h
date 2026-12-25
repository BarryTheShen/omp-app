// The window's parts, made in parts and made cheaply (`src/pace.rs`).
#pragma once

#include <QtCore/QObject>
#include <QtCore/QString>
#include <QtQml/QQmlApplicationEngine>
#include <cstdint>

void build_for(QObject *item, std::int32_t ms);
std::int32_t room_for(QObject *item, std::int32_t ms);
void settle_sizes(QObject *item);
void add_face(const QString &file);
void add_text(QObject *text, const QString &more, bool all);
void hold_colours(QObject *colours);
QString line_numbers(const QObject *text, double from, double to);
void keep_little();
void prepare_engine(QQmlApplicationEngine &engine);
