// SPDX-License-Identifier: MIT
package main

import "testing"

const dump = `Current Notification Manager state:
  Notification List:
    NotificationRecord(0x0a1b2c3d: pkg=com.whatsapp user=UserHandle{0} id=1 tag=null importance=4 key=0|com.whatsapp|1|null|10100: Notification(channel=msg))
      extras={
        android.title=String (Mom)
        android.text=String (hi)
      }
    NotificationRecord(0x0f0e0d0c: pkg=com.google.android.apps.maps user=UserHandle{0} id=-1 tag=null importance=2 key=0|com.google.android.apps.maps|-1|null|10234: Notification(channel=navigation_notification_channel pri=1))
      uid=10234 userId=0
      extras={
        android.title=String (200 m)
        android.reduced.images=Boolean (true)
        android.text=SpannableString (Поверніть праворуч на вул. Наукова (М-06))
        android.subText=String (5 хв · 2,1 км · 14:02)
      }
    NotificationRecord(0x01020304: pkg=com.waze user=UserHandle{0} id=5 tag=null importance=3 key=0|com.waze|5|null|10300: Notification(channel=waze))
      extras={
        android.title=String (Turn left)
        android.text=String (in 300 m onto Main St)
      }
`

func TestNotifs(t *testing.T) {
	ns := parseNotifs(dump)
	if len(ns) != 2 || ns[0].Pkg != "com.google.android.apps.maps" || ns[0].Texts["android.title"] != "200 m" ||
		ns[0].Texts["android.text"] != "Поверніть праворуч на вул. Наукова (М-06)" || ns[1].Texts["android.text"] != "in 300 m onto Main St" {
		t.Fatalf("%+v", ns)
	}
}

func TestAoa(t *testing.T) {
	if !aoaAdb("18d1", "2d01") || aoaAdb("04e8", "6860") || aoaAdb("18d1", "2d00") {
		t.Fatal("aoa")
	}
}
