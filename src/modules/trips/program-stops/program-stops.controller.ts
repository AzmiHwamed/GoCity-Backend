import { Body, Controller, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators';
import { AuthUser } from '../../auth/interfaces/auth-user.interface';
import { ResponseTitle } from '../../../common/response/api-response';
import { TripActivity } from '../entities/trip-activity.entity';
import { AddProgramToTripDto } from './add-program-to-trip.dto';
import { ProgramStopsService } from './program-stops.service';

@ApiTags('Programs')
@ApiBearerAuth()
@Controller('programs')
export class ProgramStopsController {
  constructor(private readonly stops: ProgramStopsService) {}

  @Post(':id/add-to-trip')
  @ApiOperation({
    summary: 'Add a single activity to one of your trips',
    description:
      'Creates a stop in the trip (editor or owner) linked to the activity by programId. ' +
      'The traveller picks the day and start time; the end comes from the activity duration. Full programs are joined instead.',
  })
  @ApiCreatedResponse({ type: TripActivity })
  @ResponseTitle('Activity added to your trip')
  addToTrip(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
    @Body() dto: AddProgramToTripDto,
  ): Promise<TripActivity> {
    return this.stops.addToTrip(id, user, dto);
  }
}
