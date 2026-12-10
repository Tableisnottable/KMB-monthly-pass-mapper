import CoreLocation
import Foundation

let start = Date(timeIntervalSince1970: 1_800_000_000)
let boardingLat = 22.33
let alightingLat = 22.35
let longitude = 114.17

func fix(_ latitude: Double, at seconds: TimeInterval, accuracy: Double = 8, speed: Double = 0) -> CLLocation {
    CLLocation(coordinate: .init(latitude: latitude, longitude: longitude), altitude: 0,
               horizontalAccuracy: accuracy, verticalAccuracy: 5, course: 0, speed: speed,
               timestamp: start.addingTimeInterval(seconds))
}

func makeJourney() throws -> NavigationSession {
    let data = Data("""
    {"id":"fixture","english":true,"index":0,"steps":[
      {"kind":"walk","title":"Walk to stop","target":{"lat":\(boardingLat),"lng":\(longitude)}},
      {"kind":"board","title":"Board at stop","target":{"lat":\(boardingLat),"lng":\(longitude)},
       "rideDestination":{"lat":\(alightingLat),"lng":\(longitude)}},
      {"kind":"ride","title":"Ride to stop","target":{"lat":\(alightingLat),"lng":\(longitude)}},
      {"kind":"alight","title":"Alight at stop","target":{"lat":\(alightingLat),"lng":\(longitude)}},
      {"kind":"arrive","title":"Arrived"}
    ]}
    """.utf8)
    return try JSONDecoder().decode(NavigationSession.self, from: data)
}

var journey = try makeJourney()
precondition(journey.valid)

let stale = fix(boardingLat, at: 0)
precondition(!journey.update(stale, now: start.addingTimeInterval(31)).advanced)
precondition(!journey.update(stale, now: start.addingTimeInterval(-6)).advanced)
precondition(journey.fix == nil)

func send(_ latitude: Double, at time: TimeInterval, accuracy: Double = 8, speed: Double = 0)
    -> (advanced: Bool, nearAlighting: Bool) {
    let location = fix(latitude, at: time, accuracy: accuracy, speed: speed)
    return journey.update(location, now: location.timestamp)
}

precondition(!send(boardingLat, at: 1).advanced)
precondition(!send(boardingLat, at: 4, accuracy: 80).advanced)
precondition(!send(boardingLat, at: 5).advanced)
precondition(!send(boardingLat, at: 5).advanced)
precondition(send(boardingLat, at: 7).advanced && journey.step.kind == .board)

precondition(!send(boardingLat + 0.005, at: 20, speed: 13).advanced)
precondition(!send(boardingLat + 0.007, at: 28, speed: 13).advanced)
precondition(!send(boardingLat, at: 30).advanced)
precondition(!send(boardingLat - 0.002, at: 40, speed: 13).advanced)
precondition(!send(boardingLat + 0.002, at: 50, speed: 13).advanced)
precondition(send(boardingLat + 0.003, at: 58, speed: 13).advanced && journey.step.kind == .ride)

precondition(!journey.move(to: 1, expected: 1), "A delayed manual command must not overwrite a GPS update")
precondition(!send(alightingLat - 0.004, at: 64, speed: 13).nearAlighting)
let near = send(alightingLat - 0.0015, at: 85, speed: 13)
precondition(near.nearAlighting && !near.advanced)
precondition(!send(alightingLat, at: 98).advanced)
precondition(send(alightingLat, at: 100).advanced && journey.step.kind == .alight)
precondition(!send(alightingLat, at: 101, speed: 5).advanced)
precondition(!send(alightingLat, at: 102).advanced)
precondition(send(alightingLat, at: 110).advanced && journey.arrived)
precondition(!send(alightingLat, at: 120).advanced)

var manual = try makeJourney()
precondition(!manual.move(to: 3, expected: 0))
precondition(manual.move(to: 1, expected: 0))
precondition(manual.move(to: 0, expected: 1))
precondition(!manual.move(to: -1, expected: 0))
print("GO checks passed: fresh and accurate GPS, boarding, near-stop detection, alighting, arrival and manual steps.")
